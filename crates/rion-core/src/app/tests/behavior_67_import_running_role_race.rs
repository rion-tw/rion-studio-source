/// Waits until the import is queued behind the held Role lease.
fn wait_for_queued_browser_operation(core: &AppCore) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while core.browser_operations.active_ticket_count() < 2 {
        assert!(Instant::now() < deadline, "the import never waited for the Role lease");
        thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn portable_import_rejects_a_role_whose_launch_finished_while_the_import_waited() {
    let (_directory, core) = core();
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let selection = crate::model::PortableDataSelectionRecord {
        games: true,
        roles: true,
        launch_workspaces: false,
        game_windows: false,
        macros: false,
        preferences: false,
    };
    let mut portable = core
        .invoke(CoreCommand::PortableExport {
            preferences: None,
            selection: selection.clone(),
        })
        .unwrap();
    portable["roles"][0]["launchUrl"] = json!("https://example.com/imported");
    let preview = core
        .invoke(CoreCommand::PortablePreview {
            raw_json: portable.to_string(),
            file_path: "/tmp/rion-racing-role-import.json".to_owned(),
        })
        .unwrap();

    // The launch owns the Role lease but has not created its runtime tab yet.
    let launch = core
        .browser_operations
        .acquire(BrowserOperationRequest {
            role_ids: vec![role_id.clone()],
            kind: "normal".to_owned(),
        })
        .unwrap();
    let import_core = Arc::clone(&core);
    let import = thread::spawn(move || {
        import_core.invoke(CoreCommand::PortableApply {
            import_id: preview["importId"].as_str().unwrap().to_owned(),
            selection,
            resolutions: Vec::new(),
        })
    });
    wait_for_queued_browser_operation(&core);
    seed_running_role(&core, &role_id);
    core.browser_operations.complete(&launch.id).unwrap();

    assert_eq!(
        import.join().unwrap().unwrap_err().code(),
        "PORTABLE_IMPORT_ROLES_RUNNING"
    );
    assert_eq!(
        core.invoke(CoreCommand::RoleGet { id: role_id }).unwrap()["launchUrl"],
        "https://example.com/play/1"
    );
    core.shutdown();
}

#[test]
fn chrome_import_never_replaces_a_role_whose_launch_finished_while_the_import_waited() {
    let (directory, core) = core();
    let source = directory.path().join("chrome-source");
    create_chrome_import_fixture(&source);
    let game_id = flyff_game_id(&core);
    let role_id = create_role(&core, &game_id, 1);
    let (import_id, profile_id) = preview_chrome_import(&core, &source);
    let launch = core
        .browser_operations
        .acquire(BrowserOperationRequest {
            role_ids: vec![role_id.clone()],
            kind: "normal".to_owned(),
        })
        .unwrap();
    let import_core = Arc::clone(&core);
    let target_role_id = role_id.clone();
    let import = thread::spawn(move || {
        drive_async_command_with(
            import_core,
            CoreCommand::ChromeProfileApply {
                import_id,
                game_id,
                consent_accepted: true,
                resolutions: vec![ChromeProfileImportResolutionRecord::Replace {
                    profile_id,
                    target_role_id,
                }],
            },
            |effect| chrome_import_effect_result(effect, "authenticated"),
        )
    });
    wait_for_queued_browser_operation(&core);
    seed_running_role(&core, &role_id);
    core.browser_operations.complete(&launch.id).unwrap();

    let (result, actions, _) = import.join().unwrap();
    let result = result.unwrap();
    assert_eq!(
        result["items"][0]["errorCode"], "ROLE_BROWSER_DATA_IN_USE",
        "{result:?}"
    );
    assert!(actions.is_empty(), "{actions:?}");
    core.shutdown();
}
