#[test]
fn selecting_another_tab_during_a_reload_does_not_leave_the_role_needing_a_restart() {
    for (stage, platform) in [
        ("prepared", "darwin"),
        ("committed", "darwin"),
        ("prepared", "win32"),
        ("committed", "win32"),
    ] {
        let label = format!("{stage}-{platform}");
        let (_directory, core) = core_for_runtime_contract(platform, 23);
        core.invoke(CoreCommand::BrowserRuntimeRegister {
            registration: chromium_registration(platform, true),
        })
        .unwrap();
        let seed = seed_controlled_role_reload(&core, &format!("reselect-{label}"));
        let selecting_core = Arc::downgrade(&core);
        let window_id = seed.window_id.clone();
        // Another selection in the same window only advances its revision.
        let select: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
            let core = selecting_core.upgrade().unwrap();
            let window = core.browser_runtime.snapshot().unwrap().windows[&window_id].clone();
            let commit = core
                .apply_runtime_intent(crate::RuntimeIntent::CommitTopology(
                    crate::RuntimeTopologyCommitInput {
                        commit_id: uuid::Uuid::new_v4().to_string(),
                        source: "rendererAdapter".to_owned(),
                        primary_window_id: window_id.clone(),
                        windows: vec![runtime_ui_window_commit(window)],
                    },
                ))
                .unwrap();
            assert_eq!(commit.status, crate::RuntimeCommitStatus::Applied);
        });
        let hook = if stage == "prepared" {
            &core.controlled_role_reload_after_prepare_hook
        } else {
            &core.controlled_role_reload_before_final_admission_hook
        };
        *hook.lock().unwrap() = Some(select);

        let mut responder = ControlledReloadResponder::success();
        let (result, _, _) = drive_async_command_with(
            Arc::clone(&core),
            controlled_reload_command(&format!("reload-{label}"), &seed),
            |effect| responder.respond(effect),
        );
        let receipt: crate::model::BrowserTabReloadReceiptRecord =
            serde_json::from_value(result.unwrap()).unwrap();
        assert_eq!(
            receipt.receipt.status,
            crate::model::SystemRuntimeOperationStatus::Applied,
            "{label}: {receipt:?}"
        );
        assert!(
            receipt
                .roles
                .iter()
                .all(|role| role.core_input_resumed && !role.restart_required),
            "{label}: {receipt:?}"
        );
        assert_controlled_reload_roles_resumed(&core, &seed.role_ids);
        core.shutdown();
    }
}
