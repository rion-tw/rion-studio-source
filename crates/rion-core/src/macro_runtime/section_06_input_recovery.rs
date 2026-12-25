impl MacroRuntime {
    pub fn ensure_input_recovery(
        &self,
        recovery_id: &str,
        role_id: &str,
    ) -> CoreResult<MacroInputRecoveryTicket> {
        try_ensure_input_recovery_shared(
            &self.shared,
            recovery_id,
            role_id,
            MacroInputRecoveryRestartPolicy::PreserveEligibleRoots,
        )?
        .ok_or_else(|| {
            CoreError::Domain {
                code: "MACRO_INPUT_RECOVERY_SUPERSEDED",
                message: "A newer role terminal state superseded macro input recovery."
                    .to_owned(),
            }
        })
    }

    #[cfg(test)]
    pub(crate) fn take_input_recovery(
        &self,
        recovery_id: &str,
        role_id: &str,
    ) -> CoreResult<Vec<MacroRestartIntent>> {
        let mut inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        if inner.input_recovery_by_role.get(role_id).map(String::as_str) != Some(recovery_id) {
            return Ok(Vec::new());
        }
        let Some(recovery) = inner.input_recoveries.remove(recovery_id) else {
            return Ok(Vec::new());
        };
        inner.input_recovery_by_role.remove(role_id);
        inner.recovering_role_ids.remove(role_id);
        inner.restart_required_role_ids.remove(role_id);
        remove_recovery_statuses(&mut inner, recovery_id);
        drop(inner);
        self.emit_statuses();
        Ok(recovery.intents)
    }

    pub fn fail_input_recovery(
        &self,
        recovery_id: &str,
        role_id: &str,
        message: &str,
    ) -> CoreResult<bool> {
        let mut inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        if inner.input_recovery_by_role.get(role_id).map(String::as_str) != Some(recovery_id) {
            return Ok(false);
        }
        let current_epoch = inner.input_epochs.get(role_id).copied().unwrap_or_default();
        if inner
            .input_recoveries
            .get(recovery_id)
            .is_some_and(|recovery| recovery.input_epoch < current_epoch)
        {
            inner
                .fenced_recovery_failures
                .insert(role_id.to_owned(), current_epoch);
        }
        inner.input_recovery_by_role.remove(role_id);
        if let Some(failed) = inner.input_recoveries.remove(recovery_id) {
            release_resumed_recovery_siblings(&mut inner, &failed);
        }
        inner.recovering_role_ids.remove(role_id);
        inner.restart_required_role_ids.insert(role_id.to_owned());
        let prefix = recovery_status_prefix(recovery_id);
        let now = Utc::now().to_rfc3339();
        for (key, status) in &mut inner.statuses {
            if key.starts_with(&prefix) {
                status.state = "failed".to_owned();
                status.error = Some(message.to_owned());
                status.updated_at = now.clone();
            }
        }
        drop(inner);
        self.emit_statuses();
        Ok(true)
    }

    pub fn input_recovery_for_role(
        &self,
        role_id: &str,
    ) -> CoreResult<Option<MacroInputRecoveryTicket>> {
        let inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        Ok(inner
            .input_recovery_by_role
            .get(role_id)
            .and_then(|recovery_id| {
                inner
                    .input_recoveries
                    .get(recovery_id)
                    .map(|recovery| recovery_ticket(recovery_id, recovery))
            }))
    }

    pub fn neutralize_input_recovery(
        &self,
        recovery_id: &str,
        role_id: &str,
        expected_input_epoch: u64,
        surface_generation: u64,
        document_instance_id: &str,
    ) -> CoreResult<Vec<String>> {
        let ticket = self
            .input_recovery_for_role(role_id)?
            .filter(|ticket| {
                ticket.recovery_id == recovery_id
                    && ticket.input_epoch == expected_input_epoch
            })
            .ok_or_else(|| CoreError::Domain {
                code: "MACRO_INPUT_RECOVERY_STALE",
                message: "The macro input recovery ticket is no longer current.".to_owned(),
            })?;
        let control = new_invocation_control(
            format!("macro-input-neutralize:{}", ticket.recovery_id),
            format!("macro-input-neutralize:{}", ticket.role_id),
            HashSet::from([ticket.role_id.clone()]),
        );
        let surface = ExactBrowserActionSurface {
            role_id: ticket.role_id.clone(),
            surface_generation,
            document_instance_id: document_instance_id.to_owned(),
        };
        perform_actions_with_control(
            &self.shared,
            &control,
            vec![(ticket.role_id.as_str(), BrowserAction::NeutralizeInput)],
            true,
            Some(&surface),
        )
        .map_err(|failure| CoreError::Effect {
            code: failure.cause_code,
            message: failure.message,
        })
    }

    pub(crate) fn input_recovery_group_tickets(
        &self,
        requested_recovery_id: &str,
    ) -> CoreResult<Vec<MacroInputRecoveryTicket>> {
        let inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        let requested_sequences = inner
            .input_recoveries
            .get(requested_recovery_id)
            .map(|recovery| {
                recovery
                    .intents
                    .iter()
                    .map(|intent| intent.sequence)
                    .collect::<HashSet<_>>()
            })
            .unwrap_or_default();
        let mut tickets = inner
            .input_recoveries
            .iter()
            .filter(|(recovery_id, recovery)| {
                *recovery_id == requested_recovery_id
                    || recovery
                        .intents
                        .iter()
                        .any(|intent| requested_sequences.contains(&intent.sequence))
            })
            .map(|(recovery_id, recovery)| recovery_ticket(recovery_id, recovery))
            .collect::<Vec<_>>();
        tickets.sort_by(|left, right| left.recovery_id.cmp(&right.recovery_id));
        Ok(tickets)
    }

    pub(crate) fn take_input_recovery_group(
        &self,
        requested_recovery_id: &str,
    ) -> CoreResult<Vec<MacroRestartIntent>> {
        let mut inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        let requested_sequences = inner
            .input_recoveries
            .get(requested_recovery_id)
            .map(|recovery| {
                recovery
                    .intents
                    .iter()
                    .map(|intent| intent.sequence)
                    .collect::<HashSet<_>>()
            })
            .unwrap_or_default();
        let recovery_ids = inner
            .input_recoveries
            .iter()
            .filter_map(|(recovery_id, recovery)| {
                (recovery_id == requested_recovery_id
                    || recovery
                        .intents
                        .iter()
                        .any(|intent| requested_sequences.contains(&intent.sequence)))
                .then_some(recovery_id.clone())
            })
            .collect::<Vec<_>>();
        let recoveries = recovery_ids
            .into_iter()
            .filter_map(|recovery_id| {
                inner
                    .input_recoveries
                    .remove(&recovery_id)
                    .map(|recovery| (recovery_id, recovery))
            })
            .collect::<HashMap<_, _>>();
        let mut intents = recoveries
            .values()
            .flat_map(|recovery| recovery.intents.clone())
            .collect::<Vec<_>>();
        intents.sort_by_key(|intent| intent.sequence);
        intents.dedup_by_key(|intent| intent.sequence);
        for (recovery_id, recovery) in recoveries {
            inner.input_recovery_by_role.remove(&recovery.role_id);
            inner.recovering_role_ids.remove(&recovery.role_id);
            inner.restart_required_role_ids.remove(&recovery.role_id);
            remove_recovery_statuses(&mut inner, &recovery_id);
        }
        drop(inner);
        self.emit_statuses();
        Ok(intents)
    }

    /// Ends the input recovery that a document-replacing fence interrupted.
    /// The replacement document starts without held input, so neither that
    /// recovery nor its failure against the replaced document requires a Role
    /// restart. Returns whether such recovery state was cleared.
    pub(crate) fn clear_recovery_replaced_by_fence(
        &self,
        role_id: &str,
        fence_epoch: u64,
    ) -> CoreResult<bool> {
        let mut inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        if inner.input_epochs.get(role_id).copied().unwrap_or_default() != fence_epoch {
            return Ok(false);
        }
        let interrupted = inner
            .input_recovery_by_role
            .get(role_id)
            .and_then(|recovery_id| inner.input_recoveries.get(recovery_id))
            .is_some_and(|recovery| recovery.input_epoch < fence_epoch);
        let failed = inner.fenced_recovery_failures.get(role_id) == Some(&fence_epoch);
        if !interrupted && !failed {
            return Ok(false);
        }
        inner.fenced_recovery_failures.remove(role_id);
        cancel_recovery_for_role(&mut inner, role_id);
        drop(inner);
        self.emit_statuses();
        Ok(true)
    }

    fn cancel_input_recovery_for_role(&self, role_id: &str) -> CoreResult<bool> {
        let mut inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        let removed = cancel_recovery_for_role(&mut inner, role_id);
        drop(inner);
        if removed {
            self.emit_statuses();
        }
        Ok(removed)
    }

    fn cancel_input_restarts(
        &self,
        cancels: impl Fn(&MacroRestartIntent) -> bool,
    ) -> CoreResult<bool> {
        let mut inner = self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        let changed = cancel_recovery_intents(&mut inner, cancels);
        drop(inner);
        if changed {
            self.emit_statuses();
        }
        Ok(changed)
    }
}

fn try_ensure_input_recovery_shared(
    shared: &Arc<Shared>,
    recovery_id: &str,
    role_id: &str,
    restart_policy: MacroInputRecoveryRestartPolicy,
) -> CoreResult<Option<MacroInputRecoveryTicket>> {
    let recovery_id = recovery_id.trim();
    let role_id = role_id.trim();
    if recovery_id.is_empty() || role_id.is_empty() {
        return Err(CoreError::InvalidInput(
            "macro input recovery identifiers are required".to_owned(),
        ));
    }
    let (ticket, controls) = {
        let mut inner = shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?;
        if let Some(active_id) = inner.input_recovery_by_role.get(role_id).cloned()
            && let Some(active) = inner.input_recoveries.get(&active_id)
        {
            return Ok(Some(recovery_ticket(&active_id, active)));
        }
        if shared.application_suspended.load(Ordering::Acquire)
            || inner.stopping_role_ids.contains(role_id)
            || inner.restart_required_role_ids.contains(role_id)
        {
            return Ok(None);
        }

        let directly_affected = inner
            .invocations
            .values()
            .filter(|control| control.role_ids.contains(role_id))
            .cloned()
            .collect::<Vec<_>>();
        let mut roots = HashMap::new();
        let mut controls = HashMap::new();
        for control in directly_affected {
            controls.insert(control.id.clone(), Arc::clone(&control));
            let root = root_invocation_control(control);
            controls.insert(root.id.clone(), Arc::clone(&root));
            roots.insert(root.id.clone(), root);
        }
        let mut intents = if restart_policy
            == MacroInputRecoveryRestartPolicy::PreserveEligibleRoots
        {
            roots
                .values()
                .filter_map(|control| {
                    control
                        .restart_intent
                        .lock()
                        .ok()
                        .and_then(|intent| intent.clone())
                })
                .collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        intents.sort_by_key(|intent| intent.sequence);
        intents.dedup_by(|left, right| left.sequence == right.sequence);

        inner.quiesced_role_ids.insert(role_id.to_owned());
        inner.recovering_role_ids.insert(role_id.to_owned());
        inner.restart_required_role_ids.remove(role_id);
        let epoch = inner.input_epochs.entry(role_id.to_owned()).or_default();
        *epoch = epoch.saturating_add(1);
        let input_epoch = *epoch;
        let recovery = MacroInputRecovery {
            input_epoch,
            intents: intents.clone(),
            role_id: role_id.to_owned(),
        };
        inner
            .input_recovery_by_role
            .insert(role_id.to_owned(), recovery_id.to_owned());
        inner
            .input_recoveries
            .insert(recovery_id.to_owned(), recovery);
        install_recovering_statuses(&mut inner, recovery_id, &roots, &intents);
        mark_stopped_roots_failed(&roots, &intents, role_id);
        let ticket = MacroInputRecoveryTicket {
            input_epoch,
            pending_macro_restart_count: intents.len().min(u32::MAX as usize) as u32,
            recovery_id: recovery_id.to_owned(),
            role_id: role_id.to_owned(),
        };
        (ticket, controls.into_values().collect::<Vec<_>>())
    };
    controls.iter().for_each(|control| cancel_control(control));
    shared.role_transfer_changed.notify_all();
    emit_statuses(shared, true);
    Ok(Some(ticket))
}

fn recovery_ticket(recovery_id: &str, recovery: &MacroInputRecovery) -> MacroInputRecoveryTicket {
    MacroInputRecoveryTicket {
        input_epoch: recovery.input_epoch,
        pending_macro_restart_count: recovery.intents.len().min(u32::MAX as usize) as u32,
        recovery_id: recovery_id.to_owned(),
        role_id: recovery.role_id.clone(),
    }
}

fn root_invocation_control(mut control: Arc<InvocationControl>) -> Arc<InvocationControl> {
    loop {
        let owner = control
            .owner_signal
            .lock()
            .ok()
            .and_then(|owner| owner.as_ref().and_then(Weak::upgrade));
        let Some(owner) = owner else {
            return control;
        };
        control = owner;
    }
}

/// A root that recovery stops without a restart intent finishes as a visible
/// failure on the affected Role instead of silently clearing its statuses.
fn mark_stopped_roots_failed(
    roots: &HashMap<String, Arc<InvocationControl>>,
    intents: &[MacroRestartIntent],
    role_id: &str,
) {
    for root in roots.values() {
        let restarting = root.restart_intent.lock().ok().is_some_and(|candidate| {
            candidate.as_ref().is_some_and(|candidate| {
                intents
                    .iter()
                    .any(|intent| intent.sequence == candidate.sequence)
            })
        });
        if restarting {
            root.restarting_after_recovery
                .store(true, Ordering::Release);
        }
        if !restarting {
            fail_for_role(root, role_id, INPUT_RECOVERY_STOPPED_MESSAGE);
        }
    }
}

/// Records why an external authority is about to cancel this invocation. A stop
/// that came first stays a stop, and the first Role that failed is reported.
fn fail_for_role(control: &InvocationControl, role_id: &str, message: &str) {
    if control.cancelled.load(Ordering::Acquire) {
        return;
    }
    if let Ok(mut failed_role_id) = control.failed_role_id.lock()
        && failed_role_id.is_none()
    {
        *failed_role_id = Some(role_id.to_owned());
        if let Ok(mut failure) = control.failure_message.lock() {
            *failure = Some(message.to_owned());
        }
    }
}

fn install_recovering_statuses(
    inner: &mut Inner,
    recovery_id: &str,
    roots: &HashMap<String, Arc<InvocationControl>>,
    intents: &[MacroRestartIntent],
) {
    let now = Utc::now().to_rfc3339();
    for intent in intents {
        let Some(root) = roots.values().find(|root| {
            root.restart_intent.lock().ok().is_some_and(|candidate| {
                candidate.as_ref().is_some_and(|candidate| candidate.sequence == intent.sequence)
            })
        }) else {
            continue;
        };
        for role_id in &root.role_ids {
            inner.statuses.insert(
                format!(
                    "{}{}|{}|{}",
                    recovery_status_prefix(recovery_id),
                    intent.sequence,
                    role_id,
                    intent.macro_id
                ),
                MacroRunStatus {
                    role_id: role_id.clone(),
                    macro_id: intent.macro_id.clone(),
                    state: "recovering".to_owned(),
                    iteration: Some(0),
                    last_click: None,
                    started_at: now.clone(),
                    updated_at: now.clone(),
                    error: None,
                },
            );
        }
    }
}

/// Drops the restart intents a user stop or Macro mutation cancels, without
/// ending the recovery of the Roles themselves.
fn cancel_recovery_intents(
    inner: &mut Inner,
    cancels: impl Fn(&MacroRestartIntent) -> bool,
) -> bool {
    let mut cancelled = HashMap::<u64, Vec<String>>::new();
    for (recovery_id, recovery) in &mut inner.input_recoveries {
        recovery.intents.retain(|intent| {
            let cancel = cancels(intent);
            if cancel {
                cancelled
                    .entry(intent.sequence)
                    .or_default()
                    .push(recovery_id.clone());
            }
            !cancel
        });
    }
    for (sequence, recovery_ids) in &cancelled {
        for recovery_id in recovery_ids {
            let prefix = format!("{}{sequence}|", recovery_status_prefix(recovery_id));
            inner.statuses.retain(|key, _| !key.starts_with(&prefix));
        }
    }
    // A member that already resumed only waited for the group it just left.
    for recovery_id in cancelled
        .values()
        .filter(|recovery_ids| recovery_ids.len() > 1)
        .flatten()
    {
        if !recovery_awaits_group_member(inner, recovery_id) {
            release_resumed_recovery(inner, recovery_id);
        }
    }
    !cancelled.is_empty()
}

/// Whether a member that has not resumed yet still shares a restart intent.
fn recovery_awaits_group_member(inner: &Inner, recovery_id: &str) -> bool {
    let Some(recovery) = inner.input_recoveries.get(recovery_id) else {
        return false;
    };
    inner.input_recoveries.values().any(|member| {
        inner.quiesced_role_ids.contains(&member.role_id)
            && member.intents.iter().any(|intent| {
                recovery
                    .intents
                    .iter()
                    .any(|candidate| candidate.sequence == intent.sequence)
            })
    })
}

fn cancel_recovery_for_role(inner: &mut Inner, role_id: &str) -> bool {
    let Some(recovery_id) = inner.input_recovery_by_role.remove(role_id) else {
        inner.recovering_role_ids.remove(role_id);
        inner.restart_required_role_ids.remove(role_id);
        return false;
    };
    if let Some(cancelled) = inner.input_recoveries.remove(&recovery_id) {
        release_resumed_recovery_siblings(inner, &cancelled);
    }
    inner.recovering_role_ids.remove(role_id);
    inner.restart_required_role_ids.remove(role_id);
    remove_recovery_statuses(inner, &recovery_id);
    true
}

/// A recovery group restarts its shared Macros only after every member resumed.
/// When one member fails or is cancelled, members that already resumed wait
/// only for it; release them without restarting the group's Macros. Members
/// still quiesced finish through their own completion.
fn release_resumed_recovery_siblings(inner: &mut Inner, ended: &MacroInputRecovery) {
    let sequences = ended
        .intents
        .iter()
        .map(|intent| intent.sequence)
        .collect::<HashSet<_>>();
    if sequences.is_empty() {
        return;
    }
    let siblings = inner
        .input_recoveries
        .iter()
        .filter(|(_, recovery)| {
            recovery
                .intents
                .iter()
                .any(|intent| sequences.contains(&intent.sequence))
        })
        .map(|(recovery_id, _)| recovery_id.clone())
        .collect::<Vec<_>>();
    for recovery_id in siblings {
        release_resumed_recovery(inner, &recovery_id);
    }
}

/// Ends a recovery whose Role already accepts input again. A Role that is
/// still quiesced finishes through its own completion instead.
fn release_resumed_recovery(inner: &mut Inner, recovery_id: &str) {
    let Some(role_id) = inner
        .input_recoveries
        .get(recovery_id)
        .map(|recovery| recovery.role_id.clone())
        .filter(|role_id| !inner.quiesced_role_ids.contains(role_id))
    else {
        return;
    };
    inner.input_recoveries.remove(recovery_id);
    if inner.input_recovery_by_role.get(&role_id).map(String::as_str) == Some(recovery_id) {
        inner.input_recovery_by_role.remove(&role_id);
        inner.recovering_role_ids.remove(&role_id);
    }
    remove_recovery_statuses(inner, recovery_id);
}

fn remove_recovery_statuses(inner: &mut Inner, recovery_id: &str) {
    let prefix = recovery_status_prefix(recovery_id);
    inner.statuses.retain(|key, _| !key.starts_with(&prefix));
}

fn recovery_status_prefix(recovery_id: &str) -> String {
    format!("macro-recovery:{recovery_id}|")
}
