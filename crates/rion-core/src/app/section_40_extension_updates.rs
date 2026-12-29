/// Clears the running-update marker on every exit.
struct ExtensionUpdateLease<'a> {
    core: &'a AppCore,
    operation_id: &'a str,
}

impl Drop for ExtensionUpdateLease<'_> {
    fn drop(&mut self) {
        if let Ok(mut runtime) = self.core.extensions.lock() {
            runtime.updating = false;
            runtime.downloads.remove(self.operation_id);
        }
    }
}

enum ExtensionUpdateStep {
    Current,
    Updated,
    Waiting,
}

impl AppCore {
    /// Installs newer store versions. A version that asks for more access waits
    /// until the user approves exactly the access that was shown.
    fn update_extensions(
        &self,
        operation_id: &str,
        approved_id: Option<&str>,
    ) -> CoreResult<Value> {
        let root = &self.user_data_dir;
        self.update_extensions_from(operation_id, approved_id, |package, cancelled| {
            match crate::extensions::latest_version(&package.id, &package.version, cancelled)? {
                Some(_) => crate::extensions::prepare(
                    root,
                    &package.id,
                    &uuid::Uuid::new_v4().to_string(),
                    cancelled,
                )
                .map(Some),
                None => Ok(None),
            }
        })
    }

    #[allow(clippy::type_complexity)]
    fn update_extensions_from(
        &self,
        operation_id: &str,
        approved_id: Option<&str>,
        fetch: impl Fn(
            &crate::model::ExtensionPackageRecord,
            &AtomicBool,
        ) -> Result<
            Option<(crate::model::ExtensionPreparedRecord, tempfile::TempDir)>,
            crate::extensions::ExtensionPackageError,
        >,
    ) -> CoreResult<Value> {
        uuid::Uuid::parse_str(operation_id)
            .map_err(|_| CoreError::InvalidInput("Invalid extension operation ID".to_owned()))?;
        let cancelled = Arc::new(AtomicBool::new(false));
        let packages: Vec<_> = {
            let mut runtime = self.lock_extensions()?;
            if runtime.updating || runtime.downloads.contains_key(operation_id) {
                return Err(CoreError::Domain {
                    code: "EXTENSIONS_UPDATE_RUNNING",
                    message: "Extensions are already being updated.".to_owned(),
                });
            }
            let packages = self
                .extensions_snapshot(&runtime)?
                .installed
                .into_iter()
                .filter(|package| !package.removed && !package.imported)
                .filter(|package| approved_id.is_none_or(|id| id == package.id))
                .collect();
            runtime.updating = true;
            runtime
                .downloads
                .insert(operation_id.to_owned(), Arc::clone(&cancelled));
            packages
        };
        let _lease = ExtensionUpdateLease {
            core: self,
            operation_id,
        };
        if packages.is_empty() && approved_id.is_some() {
            return Err(CoreError::InvalidInput(
                "Extension not installed".to_owned(),
            ));
        }
        let mut summary = crate::model::ExtensionUpdateSummaryRecord::default();
        for package in packages {
            let step = fetch(&package, &cancelled)
                .map_err(extension_package_core_error)
                .and_then(|fetched| match fetched {
                    Some(_) if cancelled.load(Ordering::Acquire) => Err(CoreError::Domain {
                        code: "EXTENSIONS_CANCELLED",
                        message: "Extension update cancelled.".to_owned(),
                    }),
                    Some((prepared, directory)) => {
                        self.apply_extension_update(prepared.package, directory, approved_id)
                    }
                    None => Ok(ExtensionUpdateStep::Current),
                });
            if cancelled.load(Ordering::Acquire) {
                return Err(CoreError::Domain {
                    code: "EXTENSIONS_CANCELLED",
                    message: "Extension update cancelled.".to_owned(),
                });
            }
            match step {
                Ok(ExtensionUpdateStep::Current) => {}
                Ok(ExtensionUpdateStep::Updated) => summary.updated_ids.push(package.id),
                Ok(ExtensionUpdateStep::Waiting) => summary.waiting_ids.push(package.id),
                // One unavailable package must not hold back the others.
                Err(error) if approved_id.is_some() => return Err(error),
                Err(_) => summary.failed_ids.push(package.id),
            }
        }
        let runtime = self.lock_extensions()?;
        serde_json::to_value(crate::model::ExtensionResultRecord {
            snapshot: self.extensions_snapshot(&runtime)?,
            update: Some(summary),
            ..Default::default()
        })
        .map_err(|error| CoreError::Internal(error.to_string()))
    }

    fn apply_extension_update(
        &self,
        candidate: crate::model::ExtensionPackageRecord,
        staging: tempfile::TempDir,
        approved_id: Option<&str>,
    ) -> CoreResult<ExtensionUpdateStep> {
        let _guard = self.state_mutation_guard()?;
        let mut runtime = self.lock_extensions()?;
        let mut snapshot = self.extensions_snapshot(&runtime)?;
        // The catalogue may have changed while the package was downloading.
        let Some(package) = snapshot.installed.iter_mut().find(|package| {
            package.id == candidate.id
                && !package.removed
                && crate::extensions::is_newer(&candidate.version, &package.version)
        }) else {
            return Ok(ExtensionUpdateStep::Current);
        };
        let added = crate::extensions::added_permissions(&package.permissions, &candidate.permissions);
        let approved = approved_id == Some(package.id.as_str())
            && package.pending_update.as_ref().is_some_and(|pending| {
                added
                    .iter()
                    .all(|permission| pending.added_permissions.contains(permission))
            });
        if !added.is_empty() && !approved {
            let pending = crate::model::ExtensionPendingUpdateRecord {
                version: candidate.version,
                added_permissions: added,
            };
            if package.pending_update.as_ref() != Some(&pending) {
                package.pending_update = Some(pending);
                self.commit_extension_catalogue(&mut runtime, &mut snapshot)?;
            }
            return Ok(ExtensionUpdateStep::Waiting);
        }
        let target = self.user_data_dir.join("extensions").join(format!(
            "{}-{}",
            package.id,
            uuid::Uuid::new_v4()
        ));
        std::fs::rename(staging.path(), &target)
            .map_err(|error| CoreError::Internal(error.to_string()))?;
        let mut superseded = std::mem::take(&mut package.superseded_directories);
        superseded.push(std::mem::take(&mut package.directory));
        *package = crate::model::ExtensionPackageRecord {
            directory: target.to_string_lossy().into_owned(),
            enabled_role_ids: std::mem::take(&mut package.enabled_role_ids),
            apply_to_all_roles: package.apply_to_all_roles,
            pending_update: None,
            superseded_directories: superseded,
            ..candidate
        };
        if let Err(error) = self.commit_extension_catalogue(&mut runtime, &mut snapshot) {
            let _ = std::fs::rename(&target, staging.path());
            return Err(error);
        }
        self.remove_unused_extension_versions(&mut runtime, &mut snapshot)?;
        Ok(ExtensionUpdateStep::Updated)
    }

    /// Deletes replaced versions once no role still runs the extension.
    fn remove_unused_extension_versions(
        &self,
        runtime: &mut crate::extensions::ExtensionRuntime,
        snapshot: &mut crate::model::ExtensionSnapshotRecord,
    ) -> CoreResult<()> {
        let mut changed = false;
        for package in &mut snapshot.installed {
            if runtime
                .roles
                .values()
                .any(|role| role.extension_ids.contains(&package.id))
            {
                continue;
            }
            let before = package.superseded_directories.len();
            package.superseded_directories.retain(|directory| {
                match crate::extensions::managed_package_directory(&self.user_data_dir, directory) {
                    Ok(path) => std::fs::remove_dir_all(path).is_err(),
                    // Already gone, or not a managed package to delete.
                    Err(_) => false,
                }
            });
            changed |= package.superseded_directories.len() != before;
        }
        if changed {
            self.commit_extension_catalogue(runtime, snapshot)?;
        }
        Ok(())
    }

    fn commit_extension_catalogue(
        &self,
        runtime: &mut crate::extensions::ExtensionRuntime,
        snapshot: &mut crate::model::ExtensionSnapshotRecord,
    ) -> CoreResult<()> {
        let mut durable = snapshot.clone();
        durable.roles.clear();
        durable.revision += 1;
        self.with_runtime(|runtime| {
            runtime.state.replace_scalar(
                "extensions".to_owned(),
                serde_json::to_value(&durable)
                    .map_err(|error| CoreError::Internal(error.to_string()))?,
            )
        })?;
        snapshot.revision = durable.revision;
        runtime.revision = snapshot.revision;
        self.emit(vec![CoreEvent::ExtensionsChanged {
            snapshot: snapshot.clone(),
        }]);
        Ok(())
    }

    fn lock_extensions(
        &self,
    ) -> CoreResult<std::sync::MutexGuard<'_, crate::extensions::ExtensionRuntime>> {
        self.extensions
            .lock()
            .map_err(|_| CoreError::Internal("Extension lock poisoned".to_owned()))
    }
}
