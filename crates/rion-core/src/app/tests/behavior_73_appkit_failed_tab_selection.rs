#[test]
fn clicking_a_failed_appkit_tab_selects_it_without_restarting_its_activation() {
    let (_directory, core) = core_for_runtime_contract("darwin", 23);
    let window_id = "appkit-failed-tab";
    let healthy_tab_id = launch_single_appkit_projection_tab(Arc::clone(&core), window_id);
    let role_id = create_role(&core, &first_game_id(&core), 2);
    let (launch, actions) = drive_command(
        Arc::clone(&core),
        command(json!({
            "type": "embeddedRoleLaunch",
            "roleId": role_id,
            "target": {
                "windowId": window_id,
                "displayId": 1,
                "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
            }
        })),
        Some("embeddedLoadRoles"),
    );
    launch.unwrap_err();
    let failed_tab_id = actions
        .iter()
        .find_map(|action| match action {
            CoreEffectAction::EmbeddedCreateTab { tab } => Some(tab.tab_id.clone()),
            _ => None,
        })
        .unwrap();

    for (sequence, tab_id) in [&healthy_tab_id, &failed_tab_id].into_iter().enumerate() {
        let mut event = current_appkit_layout_event(&core, window_id);
        event.adapter_sequence = sequence as u64 + 1;
        event.action = crate::model::AppKitRuntimeEventActionRecord::Activate {
            tab_id: tab_id.clone(),
        };
        let (receipt, _, _) = drive_async_command_with(
            Arc::clone(&core),
            CoreCommand::BrowserAppKitRuntimeEvent { event },
            |effect| effect_result(effect, None),
        );
        let receipt: crate::model::AppKitRuntimeEventReceiptRecord =
            serde_json::from_value(receipt.unwrap()).unwrap();
        assert_eq!(
            receipt.status,
            crate::model::SystemRuntimeOperationStatus::Applied
        );
        assert_eq!(
            core.browser_runtime.snapshot().unwrap().windows[window_id]
                .selected_tab_id
                .as_ref(),
            Some(tab_id)
        );
    }
    // Nothing is loading, so the tab must keep offering its retry.
    assert_eq!(
        core.browser_runtime.snapshot().unwrap().tab_activations[&failed_tab_id].phase,
        crate::model::RuntimeTabActivationPhaseRecord::Failed
    );
    core.shutdown();
}
