pub(crate) const CHROMIUM_ROLE_BROWSER_DATA_CLEAR_RECEIPT_EVIDENCE: &str =
    "electron-clear-storage-data-promise-and-cookie-readback";

impl AppCore {
    async fn delete_workspaces_runtime_aware(
        self: &Arc<Self>,
        ids: Vec<String>,
    ) -> CoreResult<Value> {
        let ids = normalize_runtime_bulk_ids(ids)?;
        let workspaces =
            self.read_typed_state_collection::<StateLaunchWorkspaceRecord>("launchWorkspaces")?;
        let existing = workspaces
            .iter()
            .map(|workspace| workspace.id.clone())
            .collect::<std::collections::HashSet<_>>();
        let mut eligible = Vec::new();
        let mut skipped = Vec::new();
        for id in ids {
            if !existing.contains(&id) {
                skipped.push(json!({ "id": id, "reason": "not_found", "relatedNames": [] }));
                continue;
            }
            eligible.push(id);
        }
        if eligible.is_empty() {
            return Ok(json!({ "deletedIds": [], "skipped": skipped }));
        }
        let eligible_set = eligible
            .iter()
            .map(String::as_str)
            .collect::<std::collections::HashSet<_>>();
        let mut operation_role_ids = workspaces
            .iter()
            .filter(|workspace| eligible_set.contains(workspace.id.as_str()))
            .flat_map(|workspace| workspace.slots.iter())
            .filter_map(|slot| slot.role_id.clone())
            .collect::<Vec<_>>();
        operation_role_ids.extend(
            self.browser_runtime
                .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)?
                .snapshot
                .workspaces
                .into_iter()
                .filter(|workspace| eligible_set.contains(workspace.workspace_id.as_str()))
                .flat_map(|workspace| workspace.role_ids),
        );
        operation_role_ids.extend(eligible.iter().map(|id| workspace_operation_key(id)));
        let lease = self
            .acquire_browser_operation_async(BrowserOperationRequest {
                role_ids: operation_role_ids,
                kind: "recoverableMutation".to_owned(),
            })
            .await?;
        let core = Arc::clone(self);
        let result = tokio::task::spawn_blocking(move || {
            let mut stopped = Vec::new();
            for id in eligible {
                match core.stop_embedded_workspace_under_active_lease(&id) {
                    Ok(()) => stopped.push(id),
                    Err(error) => skipped.push(classify_runtime_bulk_error(id, &error)),
                }
            }
            let mut result = core.mutate_state(StateMutation::WorkspacesDelete { ids: stopped })?;
            if let Some(result_skipped) = result.get_mut("skipped").and_then(Value::as_array_mut) {
                result_skipped.extend(skipped);
            }
            Ok::<_, CoreError>(result)
        })
        .await
        .map_err(|error| CoreError::Internal(error.to_string()))?;
        let completion = if result.is_ok() {
            self.browser_operations.complete(&lease.id)
        } else {
            self.browser_operations.abort(&lease.id)
        };
        match (result, completion) {
            (Ok(value), Ok(())) => Ok(value),
            (Err(error), _) | (Ok(_), Err(error)) => Err(error),
        }
    }

    fn mutate_with_role_lease(
        &self,
        role_ids: Vec<String>,
        mutation: StateMutation,
    ) -> CoreResult<Value> {
        let role_ids = role_ids
            .into_iter()
            .filter(|id| !id.trim().is_empty())
            .collect::<Vec<_>>();
        if role_ids.is_empty() {
            return self.mutate_state(mutation);
        }
        let lease = self.browser_operations.acquire(BrowserOperationRequest {
            role_ids,
            kind: "normal".to_owned(),
        })?;
        let result = self.mutate_state(mutation);
        let completion = if result.is_ok() {
            self.browser_operations.complete(&lease.id)
        } else {
            self.browser_operations.abort(&lease.id)
        };
        match (result, completion) {
            (Ok(value), Ok(())) => Ok(value),
            (Err(error), _) | (Ok(_), Err(error)) => Err(error),
        }
    }

    fn update_macro_runtime_aware(
        &self,
        id: String,
        input: crate::model::MacroUpdateInputRecord,
    ) -> CoreResult<Value> {
        let mut macros = self.read_typed_state_collection::<StateMacroRecord>("macros")?;
        let roles = self.read_typed_state_collection::<StateRoleRecord>("roles")?;
        let candidate = crate::domain::update_macro(&mut macros, &id, input.clone())?;
        if candidate.role_ids.iter().any(|role_id| {
            !roles
                .iter()
                .any(|candidate_role| candidate_role.id == *role_id)
        }) {
            return Err(CoreError::Domain {
                code: "MACRO_ROLE_ID_INVALID",
                message: "Macro role IDs must reference existing roles.".to_owned(),
            });
        }
        if input.enabled == Some(false) {
            let lease = self.macro_runtime.acquire_disable_mutation(vec![id.clone()])?;
            return self.finish_macro_mutation(lease, StateMutation::MacroUpdate { id, input });
        }
        self.mutate_macros_with_mode(vec![id.clone()], false, StateMutation::MacroUpdate { id, input })
    }

    fn mutate_macros_runtime_aware(
        &self,
        ids: Vec<String>,
        mutation: StateMutation,
    ) -> CoreResult<Value> {
        self.mutate_macros_with_mode(ids, true, mutation)
    }

    fn mutate_macros_with_mode(
        &self,
        ids: Vec<String>,
        stop_active: bool,
        mutation: StateMutation,
    ) -> CoreResult<Value> {
        let lease = self.macro_runtime.acquire_mutation(ids, stop_active)?;
        self.finish_macro_mutation(lease, mutation)
    }

    fn finish_macro_mutation(&self, lease: String, mutation: StateMutation) -> CoreResult<Value> {
        let result = self.mutate_state(mutation);
        let release = self.macro_runtime.release_mutation(&lease);
        match (result, release) {
            (Ok(value), Ok(())) => Ok(value),
            (Err(error), _) | (Ok(_), Err(error)) => Err(error),
        }
    }

    fn delete_role_saga(&self, id: &str) -> CoreResult<Value> {
        self.ensure_role_exists(id)?;
        let lease = self.browser_operations.acquire(BrowserOperationRequest {
            role_ids: vec![id.to_owned()],
            kind: "destructiveMutation".to_owned(),
        })?;
        let result = self.delete_role_saga_under_active_lease(id);
        let completion = if result.is_ok() {
            self.browser_operations.complete(&lease.id)
        } else {
            self.browser_operations.abort(&lease.id)
        };
        match (result, completion) {
            (Ok(value), Ok(())) => Ok(value),
            (Err(error), _) | (Ok(_), Err(error)) => Err(error),
        }
    }

    fn delete_role_saga_under_active_lease(&self, id: &str) -> CoreResult<Value> {
        self.ensure_role_exists(id)?;
        self.macro_runtime.stop_role(id)?;
        let operation_id = format!("role-delete-{}", uuid::Uuid::new_v4());
        let mut journal = OperationJournalRecord {
            id: operation_id.clone(),
            kind: "role_delete_v1".to_owned(),
            phase: "prepared".to_owned(),
            payload: json!({ "roleId": id }),
        };
        self.with_runtime(|runtime| runtime.state.put_operation_journal(journal.clone()))?;
        let deferred_cleanup = match crate::role_browser_data::quarantine_for_delete(
            &self.user_data_dir,
            id,
            &operation_id,
        ) {
            Ok(crate::role_browser_data::DeleteQuarantineOutcome::DeferredByWindowsLock) => true,
            Ok(crate::role_browser_data::DeleteQuarantineOutcome::Quarantined(_)) => {
                journal.phase = "quarantined".to_owned();
                if let Err(error) = self
                    .with_runtime(|runtime| runtime.state.put_operation_journal(journal.clone()))
                {
                    let _ = crate::role_browser_data::restore_quarantine(
                        &self.user_data_dir,
                        id,
                        &operation_id,
                    );
                    let _ = self.with_runtime(|runtime| {
                        runtime.state.delete_operation_journal(operation_id.clone())
                    });
                    return Err(error);
                }
                false
            }
            Err(error) => {
                let _ = self.with_runtime(|runtime| {
                    runtime.state.delete_operation_journal(operation_id.clone())
                });
                return Err(error);
            }
        };
        let deletion = self.mutate_state(StateMutation::RoleDelete {
            id: id.to_owned(),
            operation_id: Some(operation_id.clone()),
        });
        let value = match deletion {
            Ok(value) => value,
            Err(error) => {
                let restore = if deferred_cleanup {
                    Ok(())
                } else {
                    crate::role_browser_data::restore_quarantine(
                        &self.user_data_dir,
                        id,
                        &operation_id,
                    )
                };
                let _ = self.with_runtime(|runtime| {
                    runtime.state.delete_operation_journal(operation_id.clone())
                });
                restore?;
                return Err(error);
            }
        };
        if !deferred_cleanup {
            self.discard_committed_role_delete(&operation_id);
        }
        Ok(value)
    }

    /// The metadata commit already decided this deletion. A quarantine that
    /// cannot be removed yet keeps its committed journal for the next startup.
    fn discard_committed_role_delete(&self, operation_id: &str) {
        if crate::role_browser_data::discard_quarantine(&self.user_data_dir, operation_id).is_ok() {
            let _ = self.with_runtime(|runtime| {
                runtime.state.delete_operation_journal(operation_id.to_owned())
            });
        }
    }

    fn delete_roles_saga_under_active_lease(&self, ids: Vec<String>) -> CoreResult<Value> {
        for id in &ids {
            self.ensure_role_exists(id)?;
            self.macro_runtime.stop_role(id)?;
        }
        (|| {
            let mut journals = Vec::new();
            for id in &ids {
                let operation_id = format!("role-delete-{}", uuid::Uuid::new_v4());
                let mut journal = OperationJournalRecord {
                    id: operation_id.clone(),
                    kind: "role_delete_v1".to_owned(),
                    phase: "prepared".to_owned(),
                    payload: json!({ "roleId": id }),
                };
                if let Err(error) = self
                    .with_runtime(|runtime| runtime.state.put_operation_journal(journal.clone()))
                {
                    rollback_role_delete_journals(self, &journals);
                    return Err(error);
                }
                let deferred_cleanup = match crate::role_browser_data::quarantine_for_delete(
                    &self.user_data_dir,
                    id,
                    &operation_id,
                ) {
                    Ok(
                        crate::role_browser_data::DeleteQuarantineOutcome::DeferredByWindowsLock,
                    ) => true,
                    Ok(crate::role_browser_data::DeleteQuarantineOutcome::Quarantined(_)) => {
                        journal.phase = "quarantined".to_owned();
                        if let Err(error) = self.with_runtime(|runtime| {
                            runtime.state.put_operation_journal(journal.clone())
                        }) {
                            let current = vec![(id.clone(), journal.id.clone(), false)];
                            rollback_role_delete_journals(self, &current);
                            rollback_role_delete_journals(self, &journals);
                            return Err(error);
                        }
                        false
                    }
                    Err(error) => {
                        let _ = self.with_runtime(|runtime| {
                            runtime.state.delete_operation_journal(operation_id)
                        });
                        rollback_role_delete_journals(self, &journals);
                        return Err(error);
                    }
                };
                journals.push((id.clone(), journal.id, deferred_cleanup));
            }
            let operation_ids = journals
                .iter()
                .map(|(role_id, operation_id, _)| (role_id.clone(), operation_id.clone()))
                .collect();
            let deletion = self.mutate_state(StateMutation::RolesDelete {
                ids: ids.clone(),
                operation_ids,
            });
            let value = match deletion {
                Ok(value) => value,
                Err(error) => {
                    rollback_role_delete_journals(self, &journals);
                    return Err(error);
                }
            };
            for (_, operation_id, deferred_cleanup) in &journals {
                if !*deferred_cleanup {
                    self.discard_committed_role_delete(operation_id);
                }
            }
            Ok(value)
        })()
    }

    async fn clear_role_browser_data(self: &Arc<Self>, role_id: String) -> CoreResult<Value> {
        self.clear_role_browser_data_with_effect_timeout(role_id, Duration::from_secs(30))
            .await
    }

    async fn clear_role_browser_data_with_effect_timeout(
        self: &Arc<Self>,
        role_id: String,
        effect_timeout: Duration,
    ) -> CoreResult<Value> {
        self.clear_role_browser_data_with_effect_timeout_and_quarantine(
            role_id,
            effect_timeout,
            crate::role_browser_data::quarantine_for_clear,
        )
        .await
    }

    async fn clear_role_browser_data_with_effect_timeout_and_quarantine(
        self: &Arc<Self>,
        role_id: String,
        effect_timeout: Duration,
        quarantine: fn(
            &std::path::Path,
            &str,
            &str,
        ) -> CoreResult<crate::role_browser_data::DeleteQuarantineOutcome>,
    ) -> CoreResult<Value> {
        self.ensure_role_exists(&role_id)?;
        let permit = self.role_browser_data_clear_commands.admit()?;
        let core = Arc::clone(self);
        let (result_sender, result_receiver) = tokio::sync::oneshot::channel();
        thread::Builder::new()
            .name(format!("rion-role-browser-data-clear-{role_id}"))
            .spawn(move || {
                let result = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .map_err(|error| CoreError::Internal(error.to_string()))
                    .and_then(|runtime| {
                        runtime.block_on(core.clear_role_browser_data_command(
                            role_id,
                            effect_timeout,
                            quarantine,
                        ))
                    });
                drop(permit);
                let _ = result_sender.send(result);
            })
            .map_err(|error| {
                CoreError::Internal(format!(
                    "could not start role browser-data clear command worker: {error}"
                ))
            })?;
        result_receiver.await.map_err(|_| {
            CoreError::Internal(
                "role browser-data clear command worker stopped without a terminal result"
                    .to_owned(),
            )
        })?
    }

    async fn clear_role_browser_data_command(
        self: &Arc<Self>,
        role_id: String,
        effect_timeout: Duration,
        quarantine: fn(
            &std::path::Path,
            &str,
            &str,
        ) -> CoreResult<crate::role_browser_data::DeleteQuarantineOutcome>,
    ) -> CoreResult<Value> {
        self.cancel_embedded_operations(std::slice::from_ref(&role_id))?;
        let lease = self
            .acquire_browser_operation_async(BrowserOperationRequest {
                role_ids: vec![role_id.clone()],
                kind: "recoverableMutation".to_owned(),
            })
            .await?;
        let core = Arc::clone(self);
        let prepared_role_id = role_id.clone();
        let prepared = tokio::task::spawn_blocking(move || {
            core.stop_embedded_role_under_active_lease(&prepared_role_id)?;
            core.macro_runtime.stop_role(&prepared_role_id)?;
            Ok::<_, CoreError>(())
        })
        .await
        .map_err(|error| CoreError::Internal(error.to_string()))?;
        match prepared {
            Ok(()) => {}
            Err(error) => {
                let _ = self.browser_operations.abort(&lease.id);
                return Err(error);
            }
        };
        let operation_id = format!("role-browser-clear-{}", uuid::Uuid::new_v4());
        // A malformed session-choice marker fails path resolution after the lease
        // was admitted; release it like every other pre-mutation failure.
        let role_paths = match crate::role_browser_data::paths(&self.user_data_dir, &role_id) {
            Ok(paths) => paths,
            Err(error) => {
                let _ = self.browser_operations.abort(&lease.id);
                return Err(error);
            }
        };
        let journal = OperationJournalRecord {
            id: operation_id.clone(),
            kind: "role_browser_data_clear_v1".to_owned(),
            phase: "prepared".to_owned(),
            payload: json!({ "roleId": role_id, "hadDirectory": false }),
        };
        let prepare = {
            let core = Arc::clone(self);
            let role_id = role_id.clone();
            let operation_id = operation_id.clone();
            tokio::task::spawn_blocking(move || {
                core.with_runtime(|runtime| runtime.state.put_operation_journal(journal))?;
                let quarantine = match quarantine(&core.user_data_dir, &role_id, &operation_id) {
                    Ok(crate::role_browser_data::DeleteQuarantineOutcome::Quarantined(
                        had_directory,
                    )) => (had_directory, false),
                    Ok(
                        crate::role_browser_data::DeleteQuarantineOutcome::DeferredByWindowsLock,
                    ) => (true, true),
                    Err(error) => {
                        let _ = core.with_runtime(|runtime| {
                            runtime.state.delete_operation_journal(operation_id.clone())
                        });
                        return Err(error);
                    }
                };
                let (had_directory, deferred_by_windows_lock) = quarantine;
                if let Err(error) = core.with_runtime(|runtime| {
                    runtime.state.put_operation_journal(OperationJournalRecord {
                        id: operation_id.clone(),
                        kind: "role_browser_data_clear_v1".to_owned(),
                        phase: if deferred_by_windows_lock {
                            "deferred"
                        } else {
                            "quarantined"
                        }
                        .to_owned(),
                        payload: json!({
                            "roleId": role_id.clone(),
                            "hadDirectory": had_directory,
                            "deferredByWindowsLock": deferred_by_windows_lock
                        }),
                    })
                }) {
                    if had_directory && !deferred_by_windows_lock {
                        let _ = crate::role_browser_data::restore_quarantine(
                            &core.user_data_dir,
                            &role_id,
                            &operation_id,
                        );
                    }
                    let _ = core.with_runtime(|runtime| {
                        runtime.state.delete_operation_journal(operation_id)
                    });
                    return Err(error);
                }
                Ok::<_, CoreError>((had_directory, deferred_by_windows_lock))
            })
            .await
            .map_err(|error| CoreError::Internal(error.to_string()))?
        };
        let (had_directory, deferred_by_windows_lock) = match prepare {
            Ok(value) => value,
            Err(error) => {
                let _ = self.browser_operations.abort(&lease.id);
                return Err(error);
            }
        };

        let effect = self
            .request_core_effect(
                &role_id,
                CoreEffectAction::RoleBrowserDataClearSession {
                    role_id: role_id.clone(),
                    webview2_user_data_dir: role_paths.webview2_user_data_dir,
                    webkit_data_store_identifier: role_paths.webkit_data_store_identifier,
                },
                effect_timeout,
            )
            .await;
        let effect = match effect {
            Ok(effect) => effect,
            Err(error) if role_browser_data_clear_native_terminal_is_unverified(error.code()) => {
                // The helper may still own the exact role path or Chromium Session.
                // Preserve the quarantine, recovery journal, and role lease until
                // process shutdown; startup recovery is the next safe convergence
                // boundary and a late helper result is already fenced by the actor.
                return Err(error);
            }
            Err(error) => {
                let _ = rollback_role_browser_data_clear(
                    self,
                    &role_id,
                    &operation_id,
                    had_directory,
                    deferred_by_windows_lock,
                );
                let _ = self.browser_operations.abort(&lease.id);
                return Err(error);
            }
        };
        let explicit_reset = (|| -> CoreResult<_> {
            if self.runtime_contract_version < CHROMIUM_RUNTIME_MIN_CONTRACT_VERSION {
                return Ok(None);
            }
            let receipt = parse_chromium_role_clear_receipt(&effect, &role_id)?;
            let current = self.role_session_migration(role_id.clone())?;
            crate::session_migration::new_v23_explicit_reset_evidence(
                role_id.clone(),
                self.platform,
                current.as_ref(),
                format!("chromium-session-clear:{}", receipt.operation_id),
                format!("role-browser-clear:{operation_id}"),
            )
            .map(Some)
        })();
        let explicit_reset = match explicit_reset {
            Ok(evidence) => evidence,
            Err(error) => {
                let _ = rollback_role_browser_data_clear(
                    self,
                    &role_id,
                    &operation_id,
                    had_directory,
                    deferred_by_windows_lock,
                );
                let _ = self.browser_operations.abort(&lease.id);
                return Err(error);
            }
        };
        let expected_platform = match self.platform {
            rion_platform::Platform::Macos => crate::RoleSessionMigrationPlatform::Macos,
            rion_platform::Platform::Windows => crate::RoleSessionMigrationPlatform::Windows,
        };

        let commit = {
            let core = Arc::clone(self);
            let role_id = role_id.clone();
            let operation_id = operation_id.clone();
            tokio::task::spawn_blocking(move || {
                crate::role_browser_data::ensure(&core.user_data_dir, &role_id)?;
                let role = core.mutate_state(StateMutation::RoleBrowserDataReset {
                    id: role_id.clone(),
                    operation_id: operation_id.clone(),
                    expected_platform,
                    v23_explicit_reset: explicit_reset,
                });
                let role = match role {
                    Ok(role) => role,
                    Err(error) => {
                        rollback_role_browser_data_clear(
                            &core,
                            &role_id,
                            &operation_id,
                            had_directory,
                            deferred_by_windows_lock,
                        )?;
                        return Err(error);
                    }
                };
                if crate::role_browser_data::discard_quarantine(&core.user_data_dir, &operation_id)
                    .is_ok()
                {
                    let _ = core.with_runtime(|runtime| {
                        runtime.state.delete_operation_journal(operation_id)
                    });
                }
                Ok::<_, CoreError>(role)
            })
            .await
            .map_err(|error| CoreError::Internal(error.to_string()))?
        };
        let completion = if commit.is_ok() {
            #[cfg(test)]
            if let Some(hook) = self
                .role_browser_data_clear_before_domain_terminal_hook
                .lock()
                .ok()
                .and_then(|hook| hook.clone())
            {
                hook();
            }
            self.browser_operations.complete(&lease.id)
        } else {
            self.browser_operations.abort(&lease.id)
        };
        match (commit, completion) {
            (Ok(role), Ok(())) => Ok(role),
            (Err(error), _) | (Ok(_), Err(error)) => Err(error),
        }
    }

    fn state_game(&self, game_id: &str) -> CoreResult<StateGameRecord> {
        self.read_typed_state_collection::<StateGameRecord>("games")?
            .into_iter()
            .find(|game| game.id == game_id)
            .ok_or_else(|| CoreError::Domain {
                code: "GAME_NOT_FOUND",
                message: "Game not found.".to_owned(),
            })
    }

    fn state_workspace(&self, workspace_id: &str) -> CoreResult<StateLaunchWorkspaceRecord> {
        self.read_typed_state_collection::<StateLaunchWorkspaceRecord>("launchWorkspaces")?
            .into_iter()
            .find(|workspace| workspace.id == workspace_id)
            .ok_or_else(|| CoreError::Domain {
                code: "WORKSPACE_NOT_FOUND",
                message: "Launch workspace not found.".to_owned(),
            })
    }

    async fn request_core_effect(
        &self,
        handle_id: &str,
        action: CoreEffectAction,
        timeout: Duration,
    ) -> CoreResult<CoreEffectResult> {
        let handle = self
            .operation_actor
            .start(crate::operation_actor::OperationPlan {
                steps: vec![effect_step(handle_id, action, timeout, None)],
            })?;
        let outcome = handle.outcome.await.map_err(|_| {
            CoreError::Internal("operation actor stopped before returning an outcome".to_owned())
        })?;
        if let Some(error) = outcome.error {
            return Err(CoreError::Effect {
                code: error.code,
                message: error.message,
            });
        }
        outcome
            .results
            .into_iter()
            .next()
            .ok_or_else(|| CoreError::Internal("core effect returned no result".to_owned()))
    }

    async fn handle_overlay_request(
        self: &Arc<Self>,
        role_id: &str,
        request_json: &str,
        language: Option<String>,
    ) -> CoreResult<MacroOverlayViewModelRecord> {
        self.ensure_role_exists(role_id)?;
        let language = {
            let mut current = self
                .overlay_language
                .lock()
                .map_err(|_| CoreError::Internal("overlay language lock poisoned".to_owned()))?;
            if let Some(language) = language {
                validate_overlay_language(&language)?;
                *current = Some(language);
            }
            current.clone()
        };
        let request = crate::overlay::parse_request(request_json)?;
        let mut start_summary = None;
        match request {
            MacroOverlayRequestRecord::Activate
            | MacroOverlayRequestRecord::CoordinateContext
            | MacroOverlayRequestRecord::GameInputContext { .. }
            | MacroOverlayRequestRecord::List => {}
            MacroOverlayRequestRecord::Open => {
                self.request_core_effect(
                    role_id,
                    CoreEffectAction::OverlayOpenMacroPage {
                        role_id: role_id.to_owned(),
                    },
                    Duration::from_secs(10),
                )
                .await?;
            }
            MacroOverlayRequestRecord::MoveToolButton { position } => {
                let core = Arc::clone(self);
                tokio::task::spawn_blocking(move || {
                    core.patch_game_browser_settings(GameBrowserSettingsPatchRecord {
                        macro_tool_button_position: Some(position),
                        ..Default::default()
                    })
                })
                .await
                .map_err(|error| CoreError::Internal(error.to_string()))??;
            }
            MacroOverlayRequestRecord::CopyCoordinate { coordinate } => {
                self.request_core_effect(
                    role_id,
                    CoreEffectAction::OverlayCopyCoordinate { coordinate },
                    Duration::from_secs(10),
                )
                .await?;
            }
            MacroOverlayRequestRecord::Start { macro_id } => {
                let (macros, settings) =
                    self.with_runtime(|runtime| runtime.state.macro_configuration())?;
                crate::overlay::ensure_macro_available(&macros, role_id, &macro_id)?;
                let assigned_count = macros
                    .iter()
                    .find(|definition| definition.id == macro_id)
                    .map_or(0, |definition| if definition.uses_source_role() { 1 } else { definition.role_ids.len() });
                let statuses = self.macro_runtime.start(MacroStartRequest {
                    macros,
                    settings,
                    macro_id,
                    source_role_id: Some(role_id.to_owned()),
                    active_role_ids: self.macro_active_role_ids()?,
                })?;
                start_summary = Some(MacroOverlayStartSummaryRecord {
                    skipped_count: assigned_count.saturating_sub(statuses.len()) as u32,
                    started_count: statuses.len() as u32,
                });
            }
            MacroOverlayRequestRecord::Stop { macro_id } => {
                let (macros, _) =
                    self.with_runtime(|runtime| runtime.state.macro_configuration())?;
                crate::overlay::ensure_macro_available(&macros, role_id, &macro_id)?;
                if macros.iter().any(|definition| definition.id == macro_id && definition.uses_source_role()) {
                    self.macro_runtime.stop_source_macro_from_role(&macro_id, role_id)?;
                } else { self.macro_runtime.stop_macro_from_role(&macro_id, role_id)?; }
            }
            MacroOverlayRequestRecord::Press { macro_id, shortcut_cycle_id } => {
                let (macros, settings) =
                    self.with_runtime(|runtime| runtime.state.macro_configuration())?;
                crate::overlay::ensure_macro_shortcut_available(&macros, role_id, &macro_id)?;
                let assigned_count = macros
                    .iter()
                    .find(|definition| definition.id == macro_id)
                    .map_or(0, |definition| if definition.uses_source_role() { 1 } else { definition.role_ids.len() });
                crate::macro_runtime::validate_shortcut_cycle_id(&shortcut_cycle_id)?;
                let statuses = self.macro_runtime.press(MacroStartRequest {
                    macros,
                    settings,
                    macro_id,
                    source_role_id: Some(role_id.to_owned()),
                    active_role_ids: self.macro_active_role_ids()?,
                })?;
                start_summary = Some(MacroOverlayStartSummaryRecord {
                    skipped_count: assigned_count.saturating_sub(statuses.len()) as u32,
                    started_count: statuses.len() as u32,
                });
            }
            MacroOverlayRequestRecord::HoldStart {
                macro_id,
                shortcut_cycle_id,
            } => {
                let (macros, settings) =
                    self.with_runtime(|runtime| runtime.state.macro_configuration())?;
                crate::overlay::ensure_macro_shortcut_available(&macros, role_id, &macro_id)?;
                let assigned_count = macros
                    .iter()
                    .find(|definition| definition.id == macro_id)
                    .map_or(0, |definition| if definition.uses_source_role() { 1 } else { definition.role_ids.len() });
                let statuses = self.macro_runtime.hold_start(MacroHoldStartRequest {
                    start: MacroStartRequest {
                        macros,
                        settings,
                        macro_id,
                        source_role_id: Some(role_id.to_owned()),
                        active_role_ids: self.macro_active_role_ids()?,
                    },
                    shortcut_cycle_id,
                })?;
                start_summary = Some(MacroOverlayStartSummaryRecord {
                    skipped_count: assigned_count.saturating_sub(statuses.len()) as u32,
                    started_count: statuses.len() as u32,
                });
            }
            MacroOverlayRequestRecord::HoldRelease {
                macro_id,
                shortcut_cycle_id,
            } => {
                self.macro_runtime.hold_release(MacroHoldReleaseRequest {
                    macro_id,
                    source_role_id: role_id.to_owned(),
                    shortcut_cycle_id,
                })?;
            }
        }
        self.overlay_view_model(role_id, language, start_summary)
    }

    fn overlay_view_model(
        &self,
        role_id: &str,
        language: Option<String>,
        start_summary: Option<MacroOverlayStartSummaryRecord>,
    ) -> CoreResult<MacroOverlayViewModelRecord> {
        let (macros, settings) =
            self.with_runtime(|runtime| runtime.state.overlay_configuration())?;
        let shortcut_macro_ids = crate::overlay::shortcut_macro_ids(&macros, role_id);
        let macros = crate::overlay::available_macros(&macros, role_id);
        let macro_ids = macros
            .iter()
            .map(|definition| definition.id.as_str())
            .collect::<std::collections::HashSet<_>>();
        let all_statuses = self.macro_runtime.statuses()?;
        let statuses = all_statuses
            .iter()
            .filter(|status| {
                status.role_id == role_id && macro_ids.contains(status.macro_id.as_str())
            })
            .cloned()
            .collect();
        let shortcut_macro_id_set = shortcut_macro_ids
            .iter()
            .map(String::as_str)
            .collect::<std::collections::HashSet<_>>();
        let shortcut_statuses = all_statuses
            .into_iter()
            .filter(|status| shortcut_macro_id_set.contains(status.macro_id.as_str()) &&
                (status.role_id == role_id || macros.iter().any(|definition| definition.id == status.macro_id && !definition.uses_source_role())))
            .collect();
        let resolved_theme = self
            .resolved_theme
            .lock()
            .map_err(|_| CoreError::Internal("resolved theme lock poisoned".to_owned()))?
            .clone();
        Ok(MacroOverlayViewModelRecord {
            detached: false,
            language,
            macro_badge_position: settings.macro_badge_position,
            macro_tool_button_position: settings.macro_tool_button_position,
            macro_overlay: settings.macro_overlay,
            macros,
            shortcut_macro_ids,
            shortcut_statuses,
            resolved_theme,
            start_summary,
            statuses,
        })
    }
}

fn role_browser_data_clear_native_terminal_is_unverified(code: &str) -> bool {
    matches!(
        code,
        "CORE_EFFECT_TIMEOUT" | "SYSTEM_BROWSER_DATA_CLEAR_NATIVE_TERMINAL_UNVERIFIED"
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChromiumRoleBrowserDataClearReceipt {
    role_id: String,
    operation_id: String,
    cleared_storages: Vec<String>,
    cookie_readback_count: u64,
    evidence: String,
}

fn parse_chromium_role_clear_receipt(
    effect: &CoreEffectResult,
    role_id: &str,
) -> CoreResult<ChromiumRoleBrowserDataClearReceipt> {
    const STORAGES: [&str; 7] = [
        "cookies",
        "filesystem",
        "indexdb",
        "localstorage",
        "shadercache",
        "serviceworkers",
        "cachestorage",
    ];
    let receipt = effect
        .value_json
        .as_deref()
        .ok_or_else(role_clear_receipt_error)
        .and_then(|value| {
            serde_json::from_str::<ChromiumRoleBrowserDataClearReceipt>(value)
                .map_err(|_| role_clear_receipt_error())
        })?;
    if receipt.role_id != role_id
        || receipt.operation_id != effect.operation_id
        || receipt.cookie_readback_count != 0
        || receipt.evidence != CHROMIUM_ROLE_BROWSER_DATA_CLEAR_RECEIPT_EVIDENCE
        || receipt.cleared_storages.len() != STORAGES.len()
        || !receipt
            .cleared_storages
            .iter()
            .zip(STORAGES)
            .all(|(actual, expected)| actual == expected)
    {
        return Err(role_clear_receipt_error());
    }
    Ok(receipt)
}

fn role_clear_receipt_error() -> CoreError {
    CoreError::Effect {
        code: "CHROMIUM_ROLE_BROWSER_DATA_CLEAR_RECEIPT_INVALID".to_owned(),
        message: "Chromium did not return the exact browser-data clear receipt.".to_owned(),
    }
}
