#[test]
fn closing_the_last_tab_retires_its_window_from_the_unclean_recovery_cohort() {
    for platform in ["win32", "darwin"] {
        let (_directory, core) = core_for_platform_contract(platform, 23);
        let game_id = first_game_id(&core);
        let surviving_role = create_role(&core, &game_id, 1);
        let closing_role = create_role(&core, &game_id, 2);
        let surviving_window = create_saved_window(&core, "Still open");
        let closing_window = create_saved_window(&core, "Last tab closed");
        launch_role_into_saved_window(&core, &surviving_role, &surviving_window);
        launch_role_into_saved_window(&core, &closing_role, &closing_window);
        let tab_id = core.browser_runtime.snapshot().unwrap().windows[&closing_window].tabs[0]
            .id
            .clone();

        let (stopped, _, _) = drive_async_command(
            Arc::clone(&core),
            embedded_tab_stop_mutation_command(
                &format!("close-last-tab-{platform}"),
                &tab_id,
                &closing_window,
                &closing_role,
            ),
            None,
        );
        stopped.unwrap();

        assert!(
            !core
                .browser_runtime
                .snapshot()
                .unwrap()
                .windows
                .contains_key(&closing_window),
            "{platform}"
        );
        let session = core.runtime_restore_session().unwrap();
        assert!(!session.clean_exit, "{platform}");
        assert_eq!(
            session.live_window_ids,
            Some(vec![surviving_window]),
            "{platform}: crash recovery must not reopen a window the user closed"
        );
        assert_eq!(session.last_focused_window_id, None, "{platform}");
        core.shutdown();
    }
}
