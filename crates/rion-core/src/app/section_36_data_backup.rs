impl AppCore {
    fn list_data_backups(&self) -> CoreResult<Value> {
        serde_json::to_value(crate::database::list_backups(&self.user_data_dir)?)
            .map_err(|error| CoreError::Internal(error.to_string()))
    }

    /// Copies the live databases through SQLite's online backup, so running
    /// games and macros keep going while the copy is made.
    fn create_data_backup(&self, label: &str) -> CoreResult<Value> {
        crate::database::create_online_startup_backup(
            &self.user_data_dir,
            label,
            &self.app_version,
        )?;
        self.list_data_backups()
    }

    /// Turns a stored backup into an ordinary import preview. Restoring then
    /// shares the import path: its fences, conflicts, and per-section choices.
    fn preview_data_backup(&self, id: &str) -> CoreResult<Value> {
        let backup = crate::database::read_backup_snapshot(&self.user_data_dir, id)?;
        let setting = |key: &str| backup.get(key).cloned().filter(|value| !value.is_null());
        let preferences = crate::model::PortablePreferencesRecord {
            game_browser_settings: setting("gameBrowserSettings")
                .and_then(|value| serde_json::from_value(value).ok()),
            language: None,
            macro_settings: setting("macroSettings")
                .and_then(|value| serde_json::from_value(value).ok()),
            theme_mode: None,
        };
        let backup = serde_json::from_value::<crate::model::CoreStateSnapshotRecord>(backup)
            .map_err(|error| CoreError::StateDatabase(error.to_string()))?;
        let data = crate::portable::export(
            backup,
            Some(preferences),
            crate::model::PortableDataSelectionRecord {
                games: true,
                roles: true,
                launch_workspaces: true,
                game_windows: true,
                macros: true,
                preferences: true,
            },
            &self.app_version,
        )?;
        let raw_json = serde_json::to_string(&data)
            .map_err(|error| CoreError::Internal(error.to_string()))?;
        let _guard = self.state_mutation_guard()?;
        let snapshot = self.read_typed_snapshot()?;
        serde_json::to_value(self.portable()?.preview(&raw_json, id.to_owned(), snapshot)?)
            .map_err(|error| CoreError::Internal(error.to_string()))
    }
}

/// Pruning may unlink thousands of files after an upgrade, so it must never hold
/// up startup. It stops with the process and finishes on a later start.
fn prune_data_backups_in_background(user_data_dir: PathBuf) {
    let spawned = std::thread::Builder::new()
        .name("rion-backup-prune".to_owned())
        .spawn(move || {
            if let Err(error) = crate::database::prune_backups(&user_data_dir) {
                eprintln!("data backup pruning failed: {error}");
            }
        });
    if let Err(error) = spawned {
        eprintln!("data backup pruning could not start: {error}");
    }
}
