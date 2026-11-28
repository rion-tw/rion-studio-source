#[test]
fn typed_tab_stop_accepts_live_window_membership_ahead_of_core_projection() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform(platform);
        let role_id = create_role(&core, &first_game_id(&core), 1);
        drive_command(
            Arc::clone(&core),
            command(json!({
                "type": "embeddedRoleLaunch",
                "roleId": role_id,
                "target": {
                    "displayId": 1,
                    "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
                }
            })),
            None,
        )
        .0
        .unwrap();
        let snapshot = core
            .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
            .unwrap()
            .snapshot;
        let tab = snapshot.tabs.first().unwrap();
        let operation_id = format!("live-window-ahead-stop-{platform}");

        let (stopped, actions, _) = drive_async_command_with(
            Arc::clone(&core),
            embedded_tab_stop_mutation_command(
                &operation_id,
                &tab.id,
                "live-window-not-yet-projected-to-core",
                &role_id,
            ),
            |effect| effect_result_with_parent(effect, &operation_id, platform),
        );

        let stopped: BrowserRuntimeSnapshot =
            serde_json::from_value(stopped.unwrap()).unwrap();
        assert!(stopped.tabs.is_empty(), "{platform}");
        assert!(stopped.roles.is_empty(), "{platform}");
        assert!(
            actions
                .iter()
                .any(|action| matches!(action, CoreEffectAction::EmbeddedDestroyTab { .. })),
            "{platform}"
        );
        core.shutdown();
    }
}

#[test]
fn typed_tab_stop_is_idempotent_after_core_projection_is_already_absent() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform(platform);
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let stopped = runtime
            .block_on(core.invoke_async(embedded_tab_stop_mutation_command(
                &format!("already-absent-stop-{platform}"),
                "already-absent-tab",
                "already-closed-window",
                "already-absent-role",
            )))
            .unwrap();
        let stopped: BrowserRuntimeSnapshot = serde_json::from_value(stopped).unwrap();

        assert!(stopped.tabs.is_empty(), "{platform}");
        assert!(stopped.roles.is_empty(), "{platform}");
        core.shutdown();
    }
}

#[test]
fn queued_role_stop_does_not_hold_reload_admission_against_the_lease_holder() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform_contract(platform, 23);
        let role_id = create_role(&core, &first_game_id(&core), 1);
        // A delete / browser-data clear owns the role lease and then stops the
        // role under that lease, which takes the controlled-reload admission.
        let lease = core
            .browser_operations
            .acquire(BrowserOperationRequest {
                role_ids: vec![role_id.clone()],
                kind: "normal".to_owned(),
            })
            .unwrap();
        let queued_core = Arc::clone(&core);
        let queued_role_id = role_id.clone();
        let queued_stop = thread::spawn(move || queued_core.stop_embedded_role(&queued_role_id));
        let queued_deadline = Instant::now() + Duration::from_secs(10);
        while core.browser_operations.active_ticket_count() < 2 {
            assert!(
                Instant::now() < queued_deadline,
                "{platform}: stop never queued"
            );
            thread::yield_now();
        }

        let (done_sender, done_receiver) = std::sync::mpsc::channel();
        let holder_core = Arc::clone(&core);
        let holder_role_id = role_id.clone();
        thread::spawn(move || {
            let _ = done_sender
                .send(holder_core.stop_embedded_role_under_active_lease(&holder_role_id));
        });
        done_receiver
            .recv_timeout(Duration::from_secs(10))
            .unwrap_or_else(|_| panic!("{platform}: lease holder deadlocked on reload admission"))
            .unwrap();
        core.browser_operations.complete(&lease.id).unwrap();
        queued_stop.join().unwrap().unwrap();
        assert_eq!(core.browser_operations.active_ticket_count(), 0);
        core.shutdown();
    }
}
