/// A directory whose entries cannot be unlinked, like one a scanner still locks.
#[cfg(unix)]
fn set_role_directory_locked(directory: &std::path::Path, locked: bool) {
    use std::os::unix::fs::PermissionsExt;
    let mode = if locked { 0o555 } else { 0o755 };
    fs::set_permissions(directory, fs::Permissions::from_mode(mode)).unwrap();
}

#[cfg(unix)]
#[test]
fn committed_role_deletes_survive_a_locked_directory_until_a_later_startup() {
    let (directory, core) = core();
    let game_id = first_game_id(&core);
    let role_ids = [create_role(&core, &game_id, 1), create_role(&core, &game_id, 2)];
    for role_id in &role_ids {
        let paths = crate::role_browser_data::ensure(directory.path(), role_id).unwrap();
        let system = PathBuf::from(paths.system_browser_data_dir);
        fs::write(system.join("locked-file"), b"state").unwrap();
        set_role_directory_locked(&system, true);
    }

    core.delete_role_saga(&role_ids[0]).unwrap();
    core.delete_roles_saga_under_active_lease(vec![role_ids[1].clone()])
        .unwrap();
    for role_id in &role_ids {
        assert_eq!(
            core.ensure_role_exists(role_id).unwrap_err().code(),
            "ROLE_NOT_FOUND"
        );
    }
    let journals = || {
        core.with_runtime(|runtime| runtime.state.operation_journals())
            .unwrap()
    };
    assert_eq!(journals().len(), 2);

    // Still locked at the next start: recovery keeps the journals and goes on.
    core.with_runtime(|runtime| recover_operation_journals(&runtime.state, directory.path()))
        .unwrap();
    let pending = journals();
    assert_eq!(pending.len(), 2);

    for journal in &pending {
        set_role_directory_locked(
            &directory
                .path()
                .join("roles/.quarantine")
                .join(&journal.id)
                .join("browser/system"),
            false,
        );
    }
    core.with_runtime(|runtime| recover_operation_journals(&runtime.state, directory.path()))
        .unwrap();
    assert!(journals().is_empty());
    core.shutdown();
}
