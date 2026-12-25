fn launch_saved_window_role(core: &Arc<AppCore>, role_id: &str, window_id: &str) -> String {
    launch_role_into_saved_window(core, role_id, window_id);
    core.browser_runtime.snapshot().unwrap().windows[window_id]
        .tabs
        .iter()
        .find(|tab| tab.source_id == role_id)
        .unwrap()
        .id
        .clone()
}

fn close_saved_window_tab(core: &Arc<AppCore>, window_id: &str, tab_id: &str, role_id: &str) {
    let operation_id = format!("close-{tab_id}");
    drive_async_command_with(
        Arc::clone(core),
        embedded_tab_stop_mutation_command(&operation_id, tab_id, window_id, role_id),
        |effect| effect_result_with_parent(effect, &operation_id, "closed tab"),
    )
    .0
    .unwrap();
}

#[test]
fn a_closed_tab_stays_in_its_saved_window_whatever_is_saved_next() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform_contract(platform, 23);
        let game_id = first_game_id(&core);
        let roles = [1, 2, 3, 4].map(|index| create_role(&core, &game_id, index));
        let window_id = create_saved_window(&core, "Closed tabs");
        let first = launch_saved_window_role(&core, &roles[0], &window_id);
        let closed = launch_saved_window_role(&core, &roles[1], &window_id);
        let last = launch_saved_window_role(&core, &roles[2], &window_id);
        close_saved_window_tab(&core, &window_id, &closed, &roles[1]);
        assert_eq!(
            saved_tab_ids(&core, &window_id),
            [first.clone(), closed.clone(), last.clone()],
            "{platform}"
        );

        core.persist_runtime_ui_windows(std::slice::from_ref(&window_id))
            .unwrap();
        assert_eq!(
            saved_tab_ids(&core, &window_id),
            [first.clone(), closed.clone(), last.clone()],
            "{platform}"
        );
        let added = launch_saved_window_role(&core, &roles[3], &window_id);
        assert_eq!(
            saved_tab_ids(&core, &window_id),
            [first.clone(), closed.clone(), last.clone(), added.clone()],
            "{platform}"
        );

        assert_eq!(
            launch_saved_window_role(&core, &roles[1], &window_id),
            closed,
            "a relaunch reuses the saved tab on {platform}"
        );
        assert_eq!(
            saved_tab_ids(&core, &window_id),
            [first, last, added, closed],
            "the open tab order wins on {platform}"
        );
        core.shutdown();
    }
}

#[test]
fn a_tab_moved_to_another_window_leaves_its_saved_window() {
    let (_directory, core) = core_for_platform_contract("darwin", 23);
    let game_id = first_game_id(&core);
    let roles = [1, 2, 3].map(|index| create_role(&core, &game_id, index));
    let source_id = create_saved_window(&core, "Move source");
    let target_id = create_saved_window(&core, "Move target");
    let staying = launch_saved_window_role(&core, &roles[0], &source_id);
    let moving = launch_saved_window_role(&core, &roles[1], &source_id);
    let resident = launch_saved_window_role(&core, &roles[2], &target_id);
    let before = core.browser_runtime.snapshot().unwrap();
    let (source, target) = (&before.windows[&source_id], &before.windows[&target_id]);
    let (moved, _) = drive_command(
        Arc::clone(&core),
        CoreCommand::EmbeddedTabMove {
            operation_id: "move-saved-tab".to_owned(),
            tab_id: moving.clone(),
            source_window_id: source_id.clone(),
            source_window_generation: source.window_generation,
            source_topology_revision: source.revision,
            target_window_id: target_id.clone(),
            target_window_generation: target.window_generation,
            target_topology_revision: target.revision,
            before_tab_id: None,
        },
        None,
    );
    assert_eq!(moved.unwrap()["status"], "applied");

    assert_eq!(saved_tab_ids(&core, &source_id), [staying]);
    assert_eq!(saved_tab_ids(&core, &target_id), [resident, moving]);
    core.shutdown();
}
