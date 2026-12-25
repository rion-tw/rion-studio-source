fn enlarged_cell_fixture(platform: &str) -> (TempDir, Arc<AppCore>, String, String, String) {
    let (directory, core) = workspace_appearance_core(platform);
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let workspace_id = create_mixed_divider_workspace(&core, &role_id);
    let window_id = create_saved_window(&core, "Enlarged cell window");
    let (tab_id, _, _) = launch_divider_workspace(Arc::clone(&core), &workspace_id, &window_id);
    (directory, core, role_id, window_id, tab_id)
}

fn overlay_command(role_id: &str, request_type: &str) -> CoreCommand {
    CoreCommand::OverlayRequest {
        role_id: role_id.to_owned(),
        request_json: json!({ "type": request_type }).to_string(),
        language: None,
    }
}

fn slot_widths(slots: &[crate::model::StateWorkspaceSlotRecord]) -> Vec<f64> {
    slots
        .iter()
        .map(|slot| (slot.rect.width * 100.0).round() / 100.0)
        .collect()
}

fn live_slots(core: &AppCore, window_id: &str) -> Vec<crate::model::StateWorkspaceSlotRecord> {
    core.browser_runtime.snapshot().unwrap().windows[window_id].tabs[0]
        .workspace_slots
        .clone()
}

fn projected_slot_widths(actions: &[CoreEffectAction]) -> Vec<Vec<f64>> {
    actions
        .iter()
        .filter_map(|action| match action {
            CoreEffectAction::EmbeddedFollowRoleOwnership { windows, .. } => Some(windows),
            _ => None,
        })
        .flat_map(|windows| windows.iter().flat_map(|window| &window.workspace_tabs))
        .map(|tab| slot_widths(&tab.workspace_slots))
        .collect()
}

#[test]
fn a_role_enlarges_and_restores_its_workspace_cell_without_saving_it() {
    let (_directory, core, role_id, window_id, _) = enlarged_cell_fixture("win32");
    let saved = live_slots(&core, &window_id);
    let revision = core.browser_runtime.snapshot().unwrap().windows[&window_id].revision;
    let (listed, _, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "list"), None);
    assert_eq!(listed.unwrap()["cellEnlarged"], false);

    let (enlarged, actions, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "toggle-cell"), None);
    assert_eq!(enlarged.unwrap()["cellEnlarged"], true);
    assert_eq!(projected_slot_widths(&actions), [[0.12, 0.88]]);
    // The saved arrangement and its revision never change.
    assert_eq!(live_slots(&core, &window_id), saved);
    assert_eq!(
        core.browser_runtime.snapshot().unwrap().windows[&window_id].revision,
        revision
    );

    let (restored, actions, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "toggle-cell"), None);
    assert_eq!(restored.unwrap()["cellEnlarged"], false);
    assert_eq!(projected_slot_widths(&actions), [[0.5, 0.5]]);
    core.shutdown();
}

#[test]
fn a_website_takes_the_enlargement_over_from_a_role() {
    let (_directory, core, role_id, _window_id, tab_id) = enlarged_cell_fixture("win32");
    let (result, _, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "toggle-cell"), None);
    result.unwrap();
    let toggle_website = || CoreCommand::BrowserWorkspaceWebCellToggle {
        surface_id: workspace_web_surface_id(&tab_id, 0),
    };
    let (result, actions, _) = drive_async_command(Arc::clone(&core), toggle_website(), None);
    assert!(result.unwrap().is_null());
    assert_eq!(projected_slot_widths(&actions), [[0.88, 0.12]]);
    assert_eq!(core.workspace_cell_enlarged(&role_id).unwrap(), Some(false));

    let (result, _, _) = drive_async_command(
        Arc::clone(&core),
        CoreCommand::BrowserWorkspaceWebCellToggle {
            surface_id: "web-elsewhere".to_owned(),
        },
        None,
    );
    assert_eq!(result.unwrap_err().code(), "WORKSPACE_CELL_UNAVAILABLE");
    core.shutdown();
}

#[test]
fn a_failed_projection_gives_the_cell_its_previous_size_back() {
    let (_directory, core, role_id, _window_id, _) = enlarged_cell_fixture("win32");
    let (result, _, _) = drive_async_command_with(
        Arc::clone(&core),
        overlay_command(&role_id, "toggle-cell"),
        |effect| CoreEffectResult {
            effect_id: effect.effect_id,
            operation_id: effect.operation_id,
            ok: false,
            value_json: None,
            error: Some(CoreErrorPayload {
                code: "INJECTED_PROJECTION_FAILURE".to_owned(),
                message: "Injected projection failure.".to_owned(),
            }),
        },
    );
    assert_eq!(result.unwrap_err().code(), "INJECTED_PROJECTION_FAILURE");
    assert_eq!(core.workspace_cell_enlarged(&role_id).unwrap(), Some(false));
    core.shutdown();
}

#[test]
fn a_divider_continues_from_the_enlarged_layout_only_when_it_moves() {
    let (_directory, core) = workspace_appearance_core("win32");
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let workspace_id = create_mixed_divider_workspace(&core, &role_id);
    let window_id = create_saved_window(&core, "Enlarged divider window");
    let (tab_id, attempt_generation, window_generation) =
        launch_divider_workspace(Arc::clone(&core), &workspace_id, &window_id);
    let (result, _, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "toggle-cell"), None);
    result.unwrap();
    let revision = core.browser_runtime.snapshot().unwrap().windows[&window_id].revision;
    let gesture = |gesture_id: &'static str| DividerGesture {
        window_id: &window_id,
        tab_id: &tab_id,
        attempt_generation: &attempt_generation,
        gesture_id,
        host_generation: 1,
        window_generation,
    };

    // Pressing the divider without moving it keeps the saved halves.
    use crate::model::BrowserWorkspaceDividerPointerPhase as Phase;
    let pressed = gesture("pressed");
    drive_divider(Arc::clone(&core), pressed.event(1, Phase::Start, revision, None));
    let released =
        drive_divider(Arc::clone(&core), pressed.event(2, Phase::End, revision, None));
    assert!(released.durable);
    assert_eq!(slot_widths(&live_slots(&core, &window_id)), [0.5, 0.5]);
    assert_eq!(core.workspace_cell_enlarged(&role_id).unwrap(), Some(true));

    let moved = gesture("moved");
    drive_divider(Arc::clone(&core), moved.event(1, Phase::Start, revision, None));
    let receipt =
        drive_divider(Arc::clone(&core), moved.event(2, Phase::Move, revision, Some(0.3)));
    assert_eq!(slot_widths(&receipt.workspace_slots), [0.3, 0.7]);
    assert_eq!(core.workspace_cell_enlarged(&role_id).unwrap(), Some(false));
    core.shutdown();
}

#[test]
fn an_appkit_window_shows_the_enlarged_cell_from_one_exact_observation() {
    let (_directory, core, role_id, window_id, _) = enlarged_cell_fixture("darwin");
    let observation = current_appkit_layout_event(&core, &window_id);
    let content_width = observation.hosts[0].content_bounds.width;
    let (result, actions, _) = drive_async_command_with(
        Arc::clone(&core),
        overlay_command(&role_id, "toggle-cell"),
        |effect| match &effect.action {
            CoreEffectAction::EmbeddedObserveAppKitWorkspaceAppearance { window_ids } => {
                assert_eq!(window_ids, std::slice::from_ref(&window_id));
                workspace_appearance_observation_result(effect, &observation)
            }
            _ => effect_result(effect, None),
        },
    );
    assert_eq!(result.unwrap()["cellEnlarged"], true);
    let projection = actions
        .iter()
        .find_map(|action| match action {
            CoreEffectAction::EmbeddedApplyAppKitProjection { projection } => Some(projection),
            _ => None,
        })
        .expect("the enlarged AppKit layout");
    let role = &projection.windows[0].roles[0];
    assert!(f64::from(role.bounds.width) > f64::from(content_width) * 0.86);
    assert_eq!(projection.windows[0].workspace_dividers.len(), 1);
    core.shutdown();
}

#[test]
fn a_role_on_its_own_has_no_workspace_cell() {
    let (_directory, core) = workspace_appearance_core("win32");
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let (listed, _, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "list"), None);
    assert!(listed.unwrap().get("cellEnlarged").is_none());
    let (result, _, _) =
        drive_async_command(Arc::clone(&core), overlay_command(&role_id, "toggle-cell"), None);
    assert_eq!(result.unwrap_err().code(), "WORKSPACE_CELL_UNAVAILABLE");
    core.shutdown();
}
