fn chromium_role_launch(role_id: &str, window_id: &str) -> CoreCommand {
    CoreCommand::BrowserRoleLaunch {
        role_id: role_id.to_owned(),
        target: launch_focus_target(window_id),
        launch_preview_id: None,
        launch_tab_id: None,
        zoom_factor: None,
        restore_role_slots: None,
    }
}

#[test]
fn a_backpressured_launch_withdraws_its_role_and_tab_so_the_role_can_launch_again() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform_contract(platform, 23);
        let game_id = first_game_id(&core);
        let running_role_id = create_role(&core, &game_id, 1);
        let role_id = create_role(&core, &game_id, 2);
        let (running, _) = drive_launch_through_terminal(
            Arc::clone(&core),
            chromium_role_launch(&running_role_id, "shared-window"),
        );
        // Unanswered native work keeps every operation slot occupied.
        let (occupied_sender, occupied_receiver) = unbounded();
        let events = core.subscribe().unwrap();
        thread::spawn(move || {
            while let Ok(events) = events.recv() {
                for event in events {
                    if let CoreEvent::CoreEffects { effects } = event {
                        for effect in effects {
                            let _ = occupied_sender.send(effect);
                        }
                    }
                }
            }
        });
        let mut occupied = Vec::new();
        loop {
            match core.start_effect_plan_for_roles(
                vec![effect_step(
                    "occupied",
                    CoreEffectAction::EmbeddedDestroyRole {
                        role_id: "occupied".to_owned(),
                    },
                    Duration::from_secs(30),
                    None,
                )],
                &[],
            ) {
                Ok(handle) => occupied.push((handle, occupied_receiver.recv().unwrap())),
                Err(error) => {
                    assert_eq!(error.code(), "CORE_OPERATION_BACKPRESSURE");
                    break;
                }
            }
        }

        for window_id in ["shared-window", "new-window"] {
            let error = core
                .launch_embedded_role(&role_id, launch_focus_target(window_id), 1.0)
                .unwrap_err();
            assert_eq!(error.code(), "CORE_OPERATION_BACKPRESSURE", "{platform}");
        }
        let snapshot = core.browser_runtime.snapshot().unwrap();
        assert!(
            snapshot
                .browser_runtime
                .roles
                .iter()
                .all(|role| role.role_id != role_id),
            "{platform}"
        );
        assert_eq!(snapshot.browser_runtime.tabs.len(), 1, "{platform}");
        assert_eq!(
            snapshot.windows.keys().collect::<Vec<_>>(),
            ["shared-window"],
            "{platform}"
        );
        assert_eq!(
            snapshot.windows["shared-window"].selected_tab_id.as_deref(),
            running["tabId"].as_str(),
            "{platform}"
        );

        for (handle, effect) in occupied {
            core.dispatch_core_effect_results(vec![effect_result(effect, None)])
                .unwrap();
            handle.outcome.blocking_recv().unwrap();
        }
        let (admission, _) = drive_launch_through_terminal(
            Arc::clone(&core),
            chromium_role_launch(&role_id, "shared-window"),
        );
        assert_eq!(admission["disposition"], "admitted", "{platform}");
        core.shutdown();
    }
}

#[test]
fn a_failed_restored_role_demand_leaves_no_tab_in_the_live_window_topology() {
    let (_directory, core) = core_for_platform_contract("darwin", 23);
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let workspace_id = core
        .invoke(command(json!({
            "type": "workspaceCreate",
            "input": {
                "name": "Owner",
                "template": "single",
                "slots": [{"roleId": role_id, "rect": workspace_rect(0, 1)}]
            }
        })))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    drive_launch_through_terminal(
        Arc::clone(&core),
        CoreCommand::BrowserWorkspaceLaunch {
            workspace_id,
            target: launch_focus_target("owner-window"),
            launch_preview_id: None,
            launch_tab_id: None,
            restore_role_slots: None,
        },
    );
    // The Workspace owns the role, so its restored tab is a demand placeholder.
    let (restored, _, _) = drive_async_command(
        Arc::clone(&core),
        CoreCommand::BrowserRoleLaunch {
            role_id: role_id.clone(),
            target: launch_focus_target("restored-window"),
            launch_preview_id: None,
            launch_tab_id: Some("69000000-0000-4000-8000-000000000001".to_owned()),
            zoom_factor: None,
            restore_role_slots: Some(vec![GameWindowRoleSlotRecord {
                slot_id: "restored-slot".to_owned(),
                role_id,
                rect: full_window_rect(),
                browser_zoom_percent: Some(100.0),
            }]),
        },
        Some("embeddedLoadRoles"),
    );
    let error = restored.unwrap_err();
    assert_eq!(error.code(), "GAME_PAGE_LOAD_FAILED", "{error}");
    let snapshot = core.browser_runtime.snapshot().unwrap();
    assert_eq!(snapshot.browser_runtime.tabs.len(), 1);
    assert_eq!(
        snapshot.windows.keys().collect::<Vec<_>>(),
        ["owner-window"]
    );
    core.shutdown();
}
