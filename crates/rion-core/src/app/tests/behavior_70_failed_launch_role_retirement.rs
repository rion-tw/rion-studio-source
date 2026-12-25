#[test]
fn an_unproven_teardown_keeps_only_its_own_role_after_a_failed_workspace_launch() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform_contract(platform, 23);
        let game_id = first_game_id(&core);
        let stuck_role_id = create_role(&core, &game_id, 1);
        let released_role_id = create_role(&core, &game_id, 2);
        let workspace_id = core
            .invoke(command(json!({
                "type": "workspaceCreate",
                "input": {
                    "name": "Pair",
                    "template": "two_columns",
                    "slots": [
                        {"roleId": stuck_role_id, "rect": workspace_rect(0, 2)},
                        {"roleId": released_role_id, "rect": workspace_rect(1, 2)}
                    ]
                }
            })))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let failing_role_id = stuck_role_id.clone();
        let mut projected_phases = Vec::new();
        let (launch, _) = drive_command_with(
            Arc::clone(&core),
            web_workspace_launch(&workspace_id, "pair-window"),
            |effect| {
                if let CoreEffectAction::EmbeddedFollowRoleOwnership { windows, .. } =
                    &effect.action
                {
                    projected_phases.extend(
                        windows
                            .iter()
                            .flat_map(|window| window.tab_phases.iter().map(|tab| tab.phase)),
                    );
                }
                let fail = match &effect.action {
                    CoreEffectAction::EmbeddedLoadRoles { .. }
                    | CoreEffectAction::EmbeddedLoadWorkspaceSlots { .. } => {
                        Some("GAME_PAGE_LOAD_FAILED")
                    }
                    CoreEffectAction::EmbeddedDestroyRole { role_id }
                        if *role_id == failing_role_id =>
                    {
                        Some("SURFACE_TEARDOWN_UNPROVEN")
                    }
                    _ => None,
                };
                CoreEffectResult {
                    effect_id: effect.effect_id,
                    operation_id: effect.operation_id,
                    ok: fail.is_none(),
                    value_json: None,
                    error: fail.map(|code| CoreErrorPayload {
                        code: code.to_owned(),
                        message: "The fixture rejected the native effect.".to_owned(),
                    }),
                }
            },
        );
        let error = launch.unwrap_err();
        assert_eq!(error.code(), "GAME_PAGE_LOAD_FAILED", "{platform}: {error}");
        let owned = core
            .browser_runtime
            .snapshot()
            .unwrap()
            .browser_runtime
            .roles
            .into_iter()
            .map(|role| role.role_id)
            .collect::<Vec<_>>();
        assert_eq!(owned, [stuck_role_id], "{platform}");
        assert_eq!(
            projected_phases.last(),
            Some(&crate::model::RuntimeTabActivationPhaseRecord::Failed),
            "{platform}: the failed tab must reach the native projection"
        );
        core.shutdown();
    }
}
