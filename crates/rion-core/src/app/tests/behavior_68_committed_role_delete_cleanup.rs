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

    core.delete_role_saga_under_active_lease(&role_ids[0]).unwrap();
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

    // The newer deletion ended the first one's undo, which moves its data out in
    // the background; the second keeps its data in place while it can be undone.
    let role_directory = |role_id: &str| directory.path().join("roles").join(role_id);
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while role_directory(&role_ids[0]).exists() {
        assert!(std::time::Instant::now() < deadline, "the superseded data never moved");
        thread::sleep(Duration::from_millis(5));
    }
    assert!(role_directory(&role_ids[1]).exists());

    // Still locked at the next start: recovery keeps the journals and goes on.
    core.with_runtime(|runtime| recover_operation_journals(&runtime.state, directory.path()))
        .unwrap();
    let pending = journals();
    assert_eq!(pending.len(), 2);

    for journal in &pending {
        let quarantined = directory
            .path()
            .join("roles/.quarantine")
            .join(&journal.id)
            .join("browser/system");
        if quarantined.exists() {
            set_role_directory_locked(&quarantined, false);
        }
    }
    let paths = crate::role_browser_data::paths(directory.path(), &role_ids[1]).unwrap();
    set_role_directory_locked(std::path::Path::new(&paths.system_browser_data_dir), false);
    core.with_runtime(|runtime| recover_operation_journals(&runtime.state, directory.path()))
        .unwrap();
    assert!(journals().is_empty());
    assert!(!role_directory(&role_ids[1]).exists());
    core.shutdown();
}
