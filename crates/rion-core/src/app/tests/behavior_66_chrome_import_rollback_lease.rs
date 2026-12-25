#[test]
fn v23_chrome_import_commit_failure_rolls_back_its_created_role_under_the_import_lease() {
    let (directory, core) = core_for_platform_contract("darwin", 23);
    let source = directory.path().join("chrome-source");
    create_chrome_import_fixture(&source);
    let game_id = flyff_game_id(&core);
    let (import_id, profile_id) = preview_chrome_import(&core, &source);
    let role_ids = |core: &AppCore| {
        core.read_typed_state_collection::<StateRoleRecord>("roles")
            .unwrap()
            .into_iter()
            .map(|role| role.id)
            .collect::<HashSet<_>>()
    };
    let roles_before = role_ids(&core);

    let driver_core = Arc::clone(&core);
    let (finished_sender, finished_receiver) = bounded(1);
    thread::spawn(move || {
        let mut successful = v23_chrome_import_effect_driver(Arc::clone(&driver_core));
        let (result, actions, _) = drive_async_command_with(
            driver_core,
            CoreCommand::ChromeProfileApply {
                import_id,
                game_id,
                consent_accepted: true,
                resolutions: vec![ChromeProfileImportResolutionRecord::Create { profile_id }],
            },
            |effect| match &effect.action {
                CoreEffectAction::ChromeProfileImportCommit { .. } => CoreEffectResult {
                    effect_id: effect.effect_id,
                    operation_id: effect.operation_id,
                    ok: false,
                    value_json: None,
                    error: Some(CoreErrorPayload {
                        code: "SESSION_IMPORT_COMMIT_FAILED".to_owned(),
                        message: "commit failed".to_owned(),
                    }),
                },
                CoreEffectAction::ChromeProfileImportRollback { .. } => effect_result(effect, None),
                _ => successful(effect),
            },
        );
        finished_sender.send((result, actions)).unwrap();
    });
    let (result, actions) = finished_receiver
        .recv_timeout(Duration::from_secs(10))
        .expect("the rollback must not wait for the lease its own import holds");

    let result = result.unwrap();
    assert_eq!(result["items"][0]["status"], "failed", "{result:?}");
    assert!(actions.iter().any(|action| matches!(
        action,
        CoreEffectAction::ChromeProfileImportRollback { .. }
    )));
    assert_eq!(role_ids(&core), roles_before);
    assert!(
        core.with_runtime(|runtime| runtime.state.operation_journals())
            .unwrap()
            .is_empty()
    );
    core.shutdown();
}
