#[test]
fn unresponsive_role_page_is_fenced_to_its_owner_and_restarts_in_place() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = chromium_web_core(platform);
        let game_id = first_game_id(&core);
        let hung = create_role(&core, &game_id, 1);
        let sibling = create_role(&core, &game_id, 2);
        let workspace = core
            .invoke(command(json!({
                "type": "workspaceCreate", "input": {
                    "name": "Pair", "template": "two_columns", "slots": [
                        {"roleId": hung, "rect": workspace_rect(0, 2)},
                        {"roleId": sibling, "rect": workspace_rect(1, 2)}
                    ]
                }
            })))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        drive_command(
            Arc::clone(&core),
            command(json!({"type": "embeddedWorkspaceLaunch", "workspaceId": workspace, "target": {
                "windowId": "window", "displayId": 1,
                "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
            }})),
            None,
        )
        .0
        .unwrap();
        let snapshot = || {
            core.invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
                .unwrap()
                .snapshot
        };
        let owner_of = |role_id: &str| {
            snapshot()
                .roles
                .into_iter()
                .find(|role| role.role_id == role_id)
                .unwrap()
                .owner
        };
        let health = |role_id: &str| {
            core.browser_statuses()
                .unwrap()
                .into_iter()
                .find(|status| status.role_id == role_id)
                .unwrap()
                .page_health
        };
        let before = owner_of(&hung);
        let sibling_owner = owner_of(&sibling);
        let report = |unresponsive, generation| CoreCommand::EmbeddedRolePageHealth {
            role_id: hung.clone(),
            unresponsive,
            expected_tab_id: before.tab_id.clone(),
            expected_owner_generation: generation,
        };
        assert_eq!(
            core.invoke(report(true, before.generation + 1))
                .unwrap_err()
                .code(),
            "RUNTIME_ROLE_OWNER_STALE"
        );
        assert_eq!(health(&hung), None);
        core.invoke(report(true, before.generation)).unwrap();
        assert_eq!(health(&hung).as_deref(), Some("unresponsive"));
        assert_eq!(health(&sibling), None);
        core.invoke(report(false, before.generation)).unwrap();
        assert_eq!(health(&hung), None);
        core.invoke(report(true, before.generation)).unwrap();

        let (restarted, actions, _) = drive_async_command(
            Arc::clone(&core),
            CoreCommand::BrowserRoleRestart {
                role_id: hung.clone(),
            },
            None,
        );
        restarted.unwrap();
        let destroy = actions
            .iter()
            .position(|action| {
                matches!(action, CoreEffectAction::EmbeddedDestroyRole { role_id } if role_id == &hung)
            })
            .unwrap();
        let load = actions
            .iter()
            .position(|action| matches!(action, CoreEffectAction::EmbeddedLoadRoles { .. }))
            .unwrap();
        assert!(destroy < load);
        assert!(!actions
            .iter()
            .any(|action| matches!(action, CoreEffectAction::EmbeddedDestroyTab { .. })));
        let after = owner_of(&hung);
        assert_eq!(after.tab_id, before.tab_id);
        assert_eq!(after.slot_id, before.slot_id);
        assert!(after.generation > before.generation);
        assert_eq!(owner_of(&sibling), sibling_owner);
        assert_eq!(health(&hung), None);
        core.shutdown();
    }
}

#[test]
fn crashed_role_tab_restarts_in_its_own_window() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = chromium_web_core(platform);
        let game_id = first_game_id(&core);
        let role_id = create_role(&core, &game_id, 1);
        drive_command(
            Arc::clone(&core),
            command(json!({"type": "embeddedRoleLaunch", "roleId": role_id, "target": {
                "windowId": "window", "displayId": 1,
                "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
            }})),
            None,
        )
        .0
        .unwrap();
        let before = core
            .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
            .unwrap()
            .snapshot;
        let owner = before.roles[0].owner.clone();
        drive_command(
            Arc::clone(&core),
            CoreCommand::EmbeddedSystemSurfaceFailed {
                role_id: role_id.clone(),
                reason: Some("surface.process-gone".to_owned()),
                expected_tab_id: Some(owner.tab_id.clone()),
                expected_owner_generation: Some(owner.generation),
            },
            None,
        )
        .0
        .unwrap();
        assert_eq!(
            core.browser_statuses().unwrap()[0].issue_reason,
            Some(crate::model::BrowserRuntimeFailureReason::RuntimeCrashed)
        );
        drive_async_command(
            Arc::clone(&core),
            CoreCommand::BrowserRoleRestart {
                role_id: role_id.clone(),
            },
            None,
        )
        .0
        .unwrap();
        let after = core
            .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
            .unwrap()
            .snapshot;
        assert_eq!(after.tabs.len(), 1);
        assert_eq!(after.tabs[0].id, before.tabs[0].id);
        assert_eq!(after.tabs[0].window_id, "window");
        assert_eq!(after.roles[0].state, "running");
        let status = core.browser_statuses().unwrap().remove(0);
        assert_eq!(status.issue_reason, None);
        assert_eq!(status.automation_state.as_deref(), Some("ready"));
        core.shutdown();
    }
}

#[test]
fn stopped_role_closes_its_own_tab_and_opens_again() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = chromium_web_core(platform);
        let role_id = create_role(&core, &first_game_id(&core), 1);
        let snapshot = || {
            core.invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
                .unwrap()
                .snapshot
        };
        let launch = || {
            drive_command(
                Arc::clone(&core),
                command(json!({"type": "embeddedRoleLaunch", "roleId": role_id, "target": {
                    "windowId": "window", "displayId": 1,
                    "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
                }})),
                None,
            )
            .0
            .unwrap();
        };
        launch();
        let first = snapshot().roles[0].owner.clone();
        let (stopped, actions, _) = drive_async_command(
            Arc::clone(&core),
            CoreCommand::BrowserRoleStop {
                role_id: role_id.clone(),
            },
            None,
        );
        stopped.unwrap();
        assert!(actions.iter().any(|action| matches!(
            action,
            CoreEffectAction::EmbeddedDestroyTab { tab_id, .. } if *tab_id == first.tab_id
        )));
        assert!(snapshot().tabs.is_empty(), "{platform}");
        assert!(snapshot().roles.is_empty(), "{platform}");
        launch();
        assert_eq!(snapshot().roles[0].state, "running", "{platform}");
        core.shutdown();
    }
}

#[test]
fn stopping_a_workspace_role_keeps_the_workspace_tab() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = chromium_web_core(platform);
        let game_id = first_game_id(&core);
        let stopped_role = create_role(&core, &game_id, 1);
        let sibling = create_role(&core, &game_id, 2);
        let workspace = core
            .invoke(command(json!({
                "type": "workspaceCreate", "input": {
                    "name": "Pair", "template": "two_columns", "slots": [
                        {"roleId": stopped_role, "rect": workspace_rect(0, 2)},
                        {"roleId": sibling, "rect": workspace_rect(1, 2)}
                    ]
                }
            })))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        drive_command(
            Arc::clone(&core),
            command(json!({"type": "embeddedWorkspaceLaunch", "workspaceId": workspace, "target": {
                "windowId": "window", "displayId": 1,
                "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
            }})),
            None,
        )
        .0
        .unwrap();
        drive_async_command(
            Arc::clone(&core),
            CoreCommand::BrowserRoleStop {
                role_id: stopped_role,
            },
            None,
        )
        .0
        .unwrap();
        let after = core
            .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
            .unwrap()
            .snapshot;
        assert_eq!(after.tabs.len(), 1, "{platform}");
        assert_eq!(after.roles.len(), 1, "{platform}");
        assert_eq!(after.roles[0].role_id, sibling, "{platform}");
        core.shutdown();
    }
}

#[test]
fn role_released_by_an_edit_a_reset_or_a_deletion_opens_again() {
    for platform in ["darwin", "win32"] {
        for release in ["edit", "clear", "delete"] {
            let (_directory, core) = chromium_web_core(platform);
            let role_id = create_role(&core, &first_game_id(&core), 1);
            let launch = || {
                drive_command(
                    Arc::clone(&core),
                    command(json!({"type": "embeddedRoleLaunch", "roleId": role_id, "target": {
                        "windowId": "window", "displayId": 1,
                        "workArea": {"x": 0, "y": 0, "width": 1200, "height": 800}
                    }})),
                    None,
                )
                .0
                .unwrap();
            };
            launch();
            let released = match release {
                "edit" => command(json!({"type": "roleUpdate", "id": role_id, "input": {
                    "launchUrl": "https://example.com/another-server"
                }})),
                "clear" => command(json!({"type": "roleBrowserDataClear", "roleId": role_id})),
                _ => command(json!({"type": "roleDelete", "id": role_id})),
            };
            drive_async_command_with(Arc::clone(&core), released, |effect| {
                if !matches!(effect.action, CoreEffectAction::RoleBrowserDataClearSession { .. }) {
                    return effect_result(effect, None);
                }
                let receipt = json!({
                    "roleId": role_id,
                    "operationId": effect.operation_id,
                    "clearedStorages": [
                        "cookies", "filesystem", "indexdb", "localstorage",
                        "shadercache", "serviceworkers", "cachestorage"
                    ],
                    "cookieReadbackCount": 0,
                    "evidence": "electron-clear-storage-data-promise-and-cookie-readback"
                });
                CoreEffectResult {
                    effect_id: effect.effect_id,
                    operation_id: effect.operation_id,
                    ok: true,
                    value_json: Some(receipt.to_string()),
                    error: None,
                }
            })
            .0
            .unwrap();
            if release == "delete" {
                core.invoke(command(json!({"type": "deletionUndo"}))).unwrap();
            }
            launch();
            let after = core
                .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)
                .unwrap()
                .snapshot;
            assert_eq!(after.roles.len(), 1, "{platform} {release}");
            assert_eq!(after.roles[0].state, "running", "{platform} {release}");
            assert_eq!(after.tabs.len(), 1, "{platform} {release}");
            core.shutdown();
        }
    }
}
