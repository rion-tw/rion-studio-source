#[test]
fn moving_a_loading_tab_to_another_window_lets_its_launch_finish() {
    for platform in ["win32", "darwin"] {
        let (_directory, core) = core_for_platform_contract(platform, 23);
        let game_id = first_game_id(&core);
        let resident = create_role(&core, &game_id, 1);
        let loading = create_role(&core, &game_id, 2);
        let source_window = create_saved_window(&core, "Loading source");
        let target_window = create_saved_window(&core, "Move destination");
        launch_role_into_saved_window(&core, &resident, &target_window);

        let mut move_status = None;
        let (launch, _) = drive_command_with(
            Arc::clone(&core),
            command(json!({
                "type": "embeddedRoleLaunch",
                "roleId": loading,
                "target": {
                    "windowId": source_window,
                    "displayId": 1,
                    "workArea": {"x": 0, "y": 0, "width": 1440, "height": 900}
                }
            })),
            |effect| {
                if matches!(effect.action, CoreEffectAction::EmbeddedLoadRoles { .. })
                    && move_status.is_none()
                {
                    let before = core.browser_runtime.snapshot().unwrap();
                    let source = &before.windows[&source_window];
                    let target = &before.windows[&target_window];
                    let (moved, _) = drive_command(
                        Arc::clone(&core),
                        CoreCommand::EmbeddedTabMove {
                            operation_id: "move-while-loading".to_owned(),
                            tab_id: source.tabs[0].id.clone(),
                            source_window_id: source.window_id.clone(),
                            source_window_generation: source.window_generation,
                            source_topology_revision: source.revision,
                            target_window_id: target.window_id.clone(),
                            target_window_generation: target.window_generation,
                            target_topology_revision: target.revision,
                            before_tab_id: None,
                        },
                        None,
                    );
                    move_status = Some(moved.unwrap()["status"].clone());
                }
                effect_result(effect, None)
            },
        );
        assert_eq!(move_status, Some(json!("applied")), "{platform}");
        launch.unwrap();

        let after = core.browser_runtime.snapshot().unwrap();
        let tab = after.windows[&target_window]
            .tabs
            .iter()
            .find(|tab| tab.source_id == loading)
            .unwrap();
        assert_eq!(
            after.tab_activations[&tab.id].phase,
            crate::model::RuntimeTabActivationPhaseRecord::Ready,
            "{platform}"
        );
        core.shutdown();
    }
}
