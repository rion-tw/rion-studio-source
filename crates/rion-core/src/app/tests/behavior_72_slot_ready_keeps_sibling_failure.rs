#[test]
fn a_slot_becoming_ready_keeps_the_tab_degraded_while_a_sibling_surface_is_down() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) =
            core_for_runtime_contract(platform, CHROMIUM_RUNTIME_CONTRACT_VERSION);
        let mut registration = chromium_registration(platform, true);
        registration.contract_version = CHROMIUM_RUNTIME_CONTRACT_VERSION;
        core.invoke(CoreCommand::BrowserRuntimeRegister { registration })
            .unwrap();
        let workspace_id = core
            .invoke(command(json!({
                "type": "workspaceCreate",
                "input": {
                    "name": "Two Web surfaces",
                    "template": "two_columns",
                    "slots": [
                        {"web": {"lastUrl": "https://left.example.test/"}, "rect": workspace_rect(0, 2)},
                        {"web": {"lastUrl": "https://right.example.test/"}, "rect": workspace_rect(1, 2)}
                    ]
                }
            })))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let (_, actions) = drive_command(
            Arc::clone(&core),
            web_workspace_launch(&workspace_id, "two-web-window"),
            None,
        );
        let tab = actions
            .iter()
            .find_map(|action| match action {
                CoreEffectAction::EmbeddedCreateTab { tab } => Some(tab),
                _ => None,
            })
            .unwrap();
        let attempt = tab.attempt_generation.clone().unwrap();
        let window_generation = core.browser_runtime.snapshot().unwrap().windows["two-web-window"]
            .window_generation;
        let phase = || core.browser_runtime.snapshot().unwrap().tab_activations[&tab.tab_id].phase;
        let load = |slot: usize| {
            core.report_workspace_slot_load(crate::model::WorkspaceSlotLoadRecord {
                tab_id: tab.tab_id.clone(),
                slot_id: tab.slots[slot].slot_id.clone(),
                surface_id: tab.slots[slot].role.id.clone(),
                window_id: "two-web-window".to_owned(),
                attempt_generation: attempt.clone(),
                load_id: attempt.clone(),
                window_generation,
                owner_generation: 0,
                surface_generation: 0,
                revision: 0,
                phase: "loading".to_owned(),
                retryable: false,
                loading_label: None,
                failure_label: None,
                retry_label: None,
            })
            .unwrap()
            .unwrap()
        };
        let settle = |record: crate::model::WorkspaceSlotLoadRecord, phase: &str| {
            core.report_workspace_slot_load(crate::model::WorkspaceSlotLoadRecord {
                phase: phase.to_owned(),
                surface_generation: 1,
                ..record
            })
            .unwrap()
            .unwrap()
        };
        let (left, right) = (load(0), load(1));
        settle(right, "ready");
        let (failure, _, _) = drive_async_command(
            Arc::clone(&core),
            CoreCommand::BrowserWorkspaceWebSurfaceFailed {
                operation_id: format!("right-crashed-{platform}"),
                surface_id: tab.slots[1].role.id.clone(),
                surface_generation: 1,
                tab_id: tab.tab_id.clone(),
                window_id: "two-web-window".to_owned(),
                expected_attempt_generation: attempt.clone(),
                expected_window_generation: window_generation,
            },
            None,
        );
        assert_eq!(failure.unwrap()["status"], "accepted", "{platform}");

        settle(left, "ready");
        assert_eq!(
            phase(),
            crate::model::RuntimeTabActivationPhaseRecord::Degraded,
            "{platform}: the right Web surface is still down"
        );
        let (navigated, _, _) = drive_async_command(
            Arc::clone(&core),
            CoreCommand::BrowserWorkspaceWebNavigationCommitted {
                operation_id: format!("right-recovered-{platform}"),
                surface_id: tab.slots[1].role.id.clone(),
                surface_generation: 1,
                slot_id: tab.slots[1].slot_id.clone(),
                tab_id: tab.tab_id.clone(),
                window_id: "two-web-window".to_owned(),
                expected_attempt_generation: attempt.clone(),
                expected_window_generation: window_generation,
                url: "https://right.example.test/again".to_owned(),
            },
            None,
        );
        navigated.unwrap();
        assert_eq!(
            phase(),
            crate::model::RuntimeTabActivationPhaseRecord::Ready,
            "{platform}"
        );
        core.shutdown();
    }
}
