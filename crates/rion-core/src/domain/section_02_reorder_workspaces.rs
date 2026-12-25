pub fn reorder_workspaces(
    workspaces: &mut Vec<StateLaunchWorkspaceRecord>,
    ordered_ids: &[String],
) -> CoreResult<()> {
    if ordered_ids.len() != workspaces.len()
        || ordered_ids.iter().collect::<HashSet<_>>().len() != workspaces.len()
        || ordered_ids
            .iter()
            .any(|id| !workspaces.iter().any(|workspace| &workspace.id == id))
    {
        return Err(domain(
            "WORKSPACE_ORDER_INVALID",
            "Launch workspace order is invalid.",
        ));
    }
    let by_id = workspaces
        .drain(..)
        .map(|workspace| (workspace.id.clone(), workspace))
        .collect::<std::collections::HashMap<_, _>>();
    *workspaces = ordered_ids
        .iter()
        .filter_map(|id| by_id.get(id).cloned())
        .collect();
    Ok(())
}

pub fn delete_workspace(
    workspaces: &mut Vec<StateLaunchWorkspaceRecord>,
    id: &str,
) -> CoreResult<()> {
    let original_len = workspaces.len();
    workspaces.retain(|workspace| workspace.id != id);
    if original_len == workspaces.len() {
        return Err(domain("WORKSPACE_NOT_FOUND", "Launch workspace not found."));
    }
    Ok(())
}

pub fn create_game_window(
    game_windows: &mut Vec<StateGameWindowRecord>,
    input: GameWindowCreateInputRecord,
) -> CoreResult<StateGameWindowRecord> {
    if game_windows.len() >= 32 {
        return Err(domain(
            "GAME_WINDOW_LIMIT_REACHED",
            "No more than 32 game windows can be saved.",
        ));
    }
    let name = normalize_name(
        &input.name,
        "GAME_WINDOW_NAME_REQUIRED",
        "GAME_WINDOW_NAME_TOO_LONG",
    )?;
    ensure_unique_game_window_name(game_windows, &name, None)?;
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    if game_windows.iter().any(|window| window.id == id) {
        return Err(domain(
            "GAME_WINDOW_ID_CONFLICT",
            "Game window id is already in use.",
        ));
    }
    let now = chrono::Utc::now().to_rfc3339();
    let game_window = normalize_game_window(StateGameWindowRecord {
        id,
        name,
        target_display: input.target_display,
        placement: input.placement,
        tabs: Vec::new(),
        active_tab_id: None,
        created_at: now.clone(),
        updated_at: now,
    })?;
    let mut candidate = game_windows.clone();
    candidate.push(game_window.clone());
    validate_game_window_collection(&candidate)?;
    game_windows.push(game_window.clone());
    Ok(game_window)
}

pub fn update_game_window(
    game_windows: &mut [StateGameWindowRecord],
    id: &str,
    input: GameWindowUpdateInputRecord,
) -> CoreResult<StateGameWindowRecord> {
    let index = game_windows
        .iter()
        .position(|window| window.id == id)
        .ok_or_else(|| domain("GAME_WINDOW_NOT_FOUND", "Game window not found."))?;
    let current = game_windows[index].clone();
    let name = input
        .name
        .as_deref()
        .map(|name| {
            normalize_name(
                name,
                "GAME_WINDOW_NAME_REQUIRED",
                "GAME_WINDOW_NAME_TOO_LONG",
            )
        })
        .transpose()?
        .unwrap_or_else(|| current.name.clone());
    ensure_unique_game_window_name(game_windows, &name, Some(id))?;
    let tabs = input.tabs.unwrap_or_else(|| current.tabs.clone());
    let active_tab_id = input.active_tab_id.unwrap_or_else(|| {
        current
            .active_tab_id
            .filter(|active| tabs.iter().any(|tab| &tab.id == active))
    });
    let game_window = normalize_game_window(StateGameWindowRecord {
        id: current.id,
        name,
        target_display: input.target_display.unwrap_or(current.target_display),
        placement: input.placement.unwrap_or(current.placement),
        tabs,
        active_tab_id,
        created_at: current.created_at,
        updated_at: chrono::Utc::now().to_rfc3339(),
    })?;
    let mut candidate = game_windows.to_vec();
    candidate[index] = game_window.clone();
    validate_game_window_collection(&candidate)?;
    game_windows[index] = game_window.clone();
    Ok(game_window)
}

pub fn save_runtime_game_window(
    game_windows: &mut Vec<StateGameWindowRecord>,
    input: GameWindowSaveRuntimeInputRecord,
) -> CoreResult<StateGameWindowRecord> {
    if let Some(existing) = game_windows
        .iter()
        .find(|window| window.id == input.window_id)
    {
        return Ok(existing.clone());
    }

    let GameWindowSaveRuntimeInputRecord {
        window_id,
        name,
        target_display,
        placement,
        tabs,
        active_tab_id,
    } = input;
    let mut candidate = game_windows.clone();
    create_game_window(
        &mut candidate,
        GameWindowCreateInputRecord {
            id: Some(window_id.clone()),
            name,
            target_display,
            placement,
        },
    )?;
    let saved = update_game_window(
        &mut candidate,
        &window_id,
        GameWindowUpdateInputRecord {
            tabs: Some(tabs),
            active_tab_id: Some(active_tab_id),
            ..GameWindowUpdateInputRecord::default()
        },
    )?;
    *game_windows = candidate;
    Ok(saved)
}

pub fn reorder_game_windows(
    game_windows: &mut Vec<StateGameWindowRecord>,
    ordered_ids: &[String],
) -> CoreResult<()> {
    if ordered_ids.len() != game_windows.len()
        || ordered_ids.iter().collect::<HashSet<_>>().len() != game_windows.len()
        || ordered_ids
            .iter()
            .any(|id| !game_windows.iter().any(|window| &window.id == id))
    {
        return Err(domain(
            "GAME_WINDOW_ORDER_INVALID",
            "Game window order is invalid.",
        ));
    }
    let by_id = game_windows
        .drain(..)
        .map(|window| (window.id.clone(), window))
        .collect::<HashMap<_, _>>();
    *game_windows = ordered_ids
        .iter()
        .filter_map(|id| by_id.get(id).cloned())
        .collect();
    Ok(())
}

pub fn delete_game_window(
    game_windows: &mut Vec<StateGameWindowRecord>,
    id: &str,
) -> CoreResult<()> {
    let original_len = game_windows.len();
    game_windows.retain(|window| window.id != id);
    if original_len == game_windows.len() {
        return Err(domain("GAME_WINDOW_NOT_FOUND", "Game window not found."));
    }
    Ok(())
}

pub(crate) const MAX_SAVED_GAME_WINDOW_TABS: usize = 256;

pub fn validate_game_window_collection(game_windows: &[StateGameWindowRecord]) -> CoreResult<()> {
    if game_windows.len() > 32 {
        return Err(domain(
            "GAME_WINDOW_LIMIT_REACHED",
            "No more than 32 game windows can be saved.",
        ));
    }
    let mut names = HashSet::new();
    let mut window_ids = HashSet::new();
    let mut tab_count = 0usize;
    for window in game_windows {
        normalize_game_window(window.clone())?;
        if !window_ids.insert(window.id.clone()) {
            return Err(domain(
                "GAME_WINDOW_ID_DUPLICATE",
                "Game window id is already in use.",
            ));
        }
        if !names.insert(window.name.to_lowercase()) {
            return Err(domain(
                "GAME_WINDOW_NAME_DUPLICATE",
                "A game window with this name already exists.",
            ));
        }
        let mut source_keys = HashSet::new();
        for tab in &window.tabs {
            tab_count += 1;
            let source_key = format!("{}:{}", tab.tab_type, tab.source_id);
            if !source_keys.insert(source_key) {
                return Err(domain(
                    "GAME_WINDOW_TAB_CONFLICT",
                    "A saved game window cannot contain the same tab source twice.",
                ));
            }
        }
    }
    if tab_count > MAX_SAVED_GAME_WINDOW_TABS {
        return Err(domain(
            "GAME_WINDOW_TAB_LIMIT_REACHED",
            "No more than 256 game-window tabs can be saved.",
        ));
    }
    Ok(())
}

fn ensure_unique_game_window_name(
    game_windows: &[StateGameWindowRecord],
    name: &str,
    except_id: Option<&str>,
) -> CoreResult<()> {
    if game_windows.iter().any(|window| {
        Some(window.id.as_str()) != except_id && window.name.eq_ignore_ascii_case(name)
    }) {
        return Err(domain(
            "GAME_WINDOW_NAME_DUPLICATE",
            "A game window with this name already exists.",
        ));
    }
    Ok(())
}

pub(crate) fn normalize_game_window(mut window: StateGameWindowRecord) -> CoreResult<StateGameWindowRecord> {
    window.id = Uuid::parse_str(window.id.trim())
        .map_err(|_| domain("GAME_WINDOW_ID_INVALID", "Game window id is invalid."))?
        .to_string();
    window.name = normalize_name(
        &window.name,
        "GAME_WINDOW_NAME_REQUIRED",
        "GAME_WINDOW_NAME_TOO_LONG",
    )?;
    window.target_display = validate_display_target(window.target_display)?;
    window.placement = normalize_game_window_placement(window.placement)?;
    let mut tab_ids = HashSet::new();
    for tab in &mut window.tabs {
        tab.id = Uuid::parse_str(tab.id.trim())
            .map_err(|_| domain("GAME_WINDOW_TAB_INVALID", "Game window tab is invalid."))?
            .to_string();
        if !tab_ids.insert(tab.id.clone())
            || !matches!(tab.tab_type.as_str(), "role" | "workspace")
            || tab.source_id.trim().is_empty()
            || tab.source_id.len() > 128
        {
            return Err(domain(
                "GAME_WINDOW_TAB_INVALID",
                "Game window tab is invalid.",
            ));
        }
        tab.source_id = tab.source_id.trim().to_owned();
        tab.name = tab.name.trim().chars().take(256).collect();
        if tab.name.is_empty() {
            tab.name = tab.source_id.clone();
        }
        let mut role_ids = HashSet::new();
        let mut slot_ids = HashSet::new();
        for slot in &mut tab.role_slots {
            slot.slot_id = slot.slot_id.trim().to_owned();
            slot.role_id = slot.role_id.trim().to_owned();
            let rect = &slot.rect;
            if slot.slot_id.is_empty()
                || slot.slot_id.len() > 256
                || !slot_ids.insert(slot.slot_id.clone())
                || slot.role_id.is_empty()
                || slot.role_id.len() > 128
                || !role_ids.insert(slot.role_id.clone())
                || !rect.x.is_finite()
                || !rect.y.is_finite()
                || !rect.width.is_finite()
                || !rect.height.is_finite()
                || rect.x < 0.0
                || rect.y < 0.0
                || rect.width <= 0.0
                || rect.height <= 0.0
                || rect.x + rect.width > 1.000_001
                || rect.y + rect.height > 1.000_001
                || slot.browser_zoom_percent.is_some_and(|percent| {
                    !percent.is_finite() || !(25.0..=500.0).contains(&percent)
                })
            {
                return Err(domain(
                    "GAME_WINDOW_TAB_LAYOUT_INVALID",
                    "Game window tab role slots are invalid or duplicated.",
                ));
            }
        }
        if tab.tab_type == "role" && !tab.workspace_slots.is_empty() {
            return Err(domain(
                "GAME_WINDOW_TAB_LAYOUT_INVALID",
                "A role tab cannot contain workspace slots.",
            ));
        }
        if !tab.workspace_slots.is_empty() {
            if tab.workspace_slots.len() > 9 {
                return Err(domain(
                    "GAME_WINDOW_TAB_LAYOUT_INVALID",
                    "A saved workspace layout cannot contain more than 9 slots.",
                ));
            }
            let mut workspace_slot_ids = HashSet::new();
            let mut workspace_role_ids = HashSet::new();
            let mut derived_role_slots = Vec::new();
            for slot in &mut tab.workspace_slots {
                slot.id = slot.id.trim().to_owned();
                slot.role_id = slot.role_id.take().and_then(|role_id| {
                    let role_id = role_id.trim().to_owned();
                    (!role_id.is_empty()).then_some(role_id)
                });
                slot.web = slot.web.take().map(normalize_workspace_web).transpose()?;
                let rect = &slot.rect;
                if slot.id.is_empty()
                    || slot.id.len() > 256
                    || !workspace_slot_ids.insert(slot.id.clone())
                    || (slot.role_id.is_some() && slot.web.is_some())
                    || slot.role_id.as_ref().is_some_and(|role_id| {
                        role_id.len() > 128 || !workspace_role_ids.insert(role_id.clone())
                    })
                    || !rect.x.is_finite()
                    || !rect.y.is_finite()
                    || !rect.width.is_finite()
                    || !rect.height.is_finite()
                    || rect.x < 0.0
                    || rect.y < 0.0
                    || rect.width <= 0.0
                    || rect.height <= 0.0
                    || rect.x + rect.width > 1.000_001
                    || rect.y + rect.height > 1.000_001
                    || (slot.role_id.is_none()
                        && slot.web.is_none()
                        && slot.browser_zoom_percent.is_some())
                {
                    return Err(domain(
                        "GAME_WINDOW_TAB_LAYOUT_INVALID",
                        "Game window workspace slots are invalid or duplicated.",
                    ));
                }
                slot.browser_zoom_percent = slot
                    .browser_zoom_percent
                    .map(normalize_workspace_slot_zoom)
                    .transpose()?;
                if let Some(role_id) = &slot.role_id {
                    derived_role_slots.push(GameWindowRoleSlotRecord {
                        slot_id: slot.id.clone(),
                        role_id: role_id.clone(),
                        rect: slot.rect.clone(),
                        browser_zoom_percent: slot.browser_zoom_percent,
                    });
                }
            }
            if derived_role_slots != tab.role_slots {
                return Err(domain(
                    "GAME_WINDOW_TAB_LAYOUT_INVALID",
                    "Game window workspace slots do not match their role-slot subset.",
                ));
            }
        }
        if tab.tab_type == "role"
            && (tab.role_slots.len() != 1 || tab.role_slots[0].role_id != tab.source_id)
        {
            return Err(domain(
                "GAME_WINDOW_TAB_INVALID",
                "A role tab must contain exactly its source role.",
            ));
        }
        if tab.tab_type == "workspace"
            && tab.role_slots.is_empty()
            && !tab
                .workspace_slots
                .iter()
                .any(|slot| slot.role_id.is_some() || slot.web.is_some())
        {
            return Err(domain(
                "GAME_WINDOW_TAB_INVALID",
                "A workspace tab must contain at least one role or web app.",
            ));
        }
    }
    window.active_tab_id = if window.tabs.is_empty() {
        None
    } else {
        window
            .active_tab_id
            .filter(|active| {
                window
                    .tabs
                    .iter()
                    .any(|tab| &tab.id == active && !tab.hidden)
            })
            .or_else(|| {
                window
                    .tabs
                    .iter()
                    .find(|tab| !tab.hidden)
                    .map(|tab| tab.id.clone())
            })
    };
    Ok(window)
}

fn normalize_game_window_placement(
    mut placement: GameWindowPlacementRecord,
) -> CoreResult<GameWindowPlacementRecord> {
    if placement.saved_work_area.width <= 0
        || placement.saved_work_area.height <= 0
        || placement.normal_bounds.width <= 0
        || placement.normal_bounds.height <= 0
        || !matches!(
            placement.presentation.as_str(),
            "normal" | "maximized" | "fullscreen"
        )
    {
        return Err(domain(
            "GAME_WINDOW_PLACEMENT_INVALID",
            "Game window placement is invalid.",
        ));
    }
    let area = &placement.saved_work_area;
    placement.normal_bounds.width = placement
        .normal_bounds
        .width
        .max(640.min(area.width))
        .min(area.width);
    placement.normal_bounds.height = placement
        .normal_bounds
        .height
        .max(480.min(area.height))
        .min(area.height);
    let max_x = area
        .x
        .saturating_add(area.width.saturating_sub(placement.normal_bounds.width));
    let max_y = area
        .y
        .saturating_add(area.height.saturating_sub(placement.normal_bounds.height));
    placement.normal_bounds.x = placement.normal_bounds.x.clamp(area.x, max_x);
    placement.normal_bounds.y = placement.normal_bounds.y.clamp(area.y, max_y);
    Ok(placement)
}

/// Clears `role_id` from every Workspace slot and returns the indexes of the
/// Workspaces that changed, so persistence rewrites only those records.
pub fn clear_workspace_role(
    workspaces: &mut [StateLaunchWorkspaceRecord],
    role_id: &str,
) -> Vec<usize> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut changed_indexes = Vec::new();
    for (index, workspace) in workspaces.iter_mut().enumerate() {
        let mut changed = false;
        for slot in &mut workspace.slots {
            if slot.role_id.as_deref() == Some(role_id) {
                // Zoom belongs to slot content; an emptied slot keeps none,
                // matching `normalize_workspace_slots` and runtime admission.
                slot.role_id = None;
                slot.browser_zoom_percent = None;
                changed = true;
            }
        }
        if changed {
            workspace.updated_at = now.clone();
            changed_indexes.push(index);
        }
    }
    changed_indexes
}

/// Removes saved Game Window content whose Role or Workspace source was deleted
/// so every remaining saved tab can still be restored. Role tabs for a deleted
/// Role and Workspace tabs for a deleted Workspace are removed.
///
/// A Workspace tab restores the current Workspace definition and takes only its
/// geometry from the saved layout snapshot, so a deleted Role is cleared from
/// that snapshot (together with its slot zoom) and the tab is removed only when
/// the current Workspace, given in `workspaces`, is gone or has no Role or Web
/// content left. A snapshot left without content is rebuilt from the current
/// Workspace; when even that cannot be saved, the tab is removed.
///
/// A window may become empty; empty saved windows remain valid domain records.
/// A window that no longer normalizes is left unchanged, so pruning never makes
/// deleting its source fail. Returns the indexes of the windows that changed.
pub(crate) fn prune_game_window_sources(
    game_windows: &mut [StateGameWindowRecord],
    deleted_role_ids: &[String],
    deleted_workspace_ids: &[String],
    workspaces: &[StateLaunchWorkspaceRecord],
) -> Vec<usize> {
    let deleted_roles = deleted_role_ids
        .iter()
        .map(String::as_str)
        .collect::<HashSet<_>>();
    let deleted_workspaces = deleted_workspace_ids
        .iter()
        .map(String::as_str)
        .collect::<HashSet<_>>();
    let now = chrono::Utc::now().to_rfc3339();
    let mut changed = Vec::new();
    for (index, window) in game_windows.iter_mut().enumerate() {
        let mut tabs = Vec::with_capacity(window.tabs.len());
        for saved in &window.tabs {
            match saved.tab_type.as_str() {
                "role" if deleted_roles.contains(saved.source_id.as_str()) => {}
                "workspace" if deleted_workspaces.contains(saved.source_id.as_str()) => {}
                "workspace" => {
                    let mut tab = saved.clone();
                    clear_deleted_snapshot_roles(&mut tab, &deleted_roles);
                    if tab == *saved {
                        tabs.push(tab);
                        continue;
                    }
                    let Some(workspace) = workspaces
                        .iter()
                        .find(|workspace| workspace.id == saved.source_id)
                        .filter(|workspace| {
                            workspace.slots.iter().any(|slot| {
                                slot.web.is_some()
                                    || slot
                                        .role_id
                                        .as_deref()
                                        .is_some_and(|role_id| !deleted_roles.contains(role_id))
                            })
                        })
                    else {
                        continue;
                    };
                    if !game_window_tab_has_content(&tab) {
                        rebuild_workspace_tab_snapshot(&mut tab, saved, workspace, &deleted_roles);
                        // A Workspace definition that a saved snapshot cannot
                        // hold leaves the tab nothing it can restore.
                        let probe = StateGameWindowRecord {
                            tabs: vec![tab.clone()],
                            active_tab_id: None,
                            ..window.clone()
                        };
                        if normalize_game_window(probe).is_err() {
                            continue;
                        }
                    }
                    tabs.push(tab);
                }
                _ => tabs.push(saved.clone()),
            }
        }
        if tabs == window.tabs {
            continue;
        }
        // A removed active tab falls back through the same normalization that
        // admits every saved window: the first remaining visible tab, or none.
        let active_tab_id = window
            .active_tab_id
            .clone()
            .filter(|active| tabs.iter().any(|tab| &tab.id == active));
        if let Ok(pruned) = normalize_game_window(StateGameWindowRecord {
            tabs,
            active_tab_id,
            updated_at: now.clone(),
            ..window.clone()
        }) {
            *window = pruned;
            changed.push(index);
        }
    }
    changed
}

fn clear_deleted_snapshot_roles(tab: &mut GameWindowTabRecord, deleted_roles: &HashSet<&str>) {
    tab.role_slots
        .retain(|slot| !deleted_roles.contains(slot.role_id.as_str()));
    for slot in &mut tab.workspace_slots {
        if slot
            .role_id
            .as_deref()
            .is_some_and(|role_id| deleted_roles.contains(role_id))
        {
            slot.role_id = None;
            slot.browser_zoom_percent = None;
        }
    }
}

fn game_window_tab_has_content(tab: &GameWindowTabRecord) -> bool {
    !tab.role_slots.is_empty()
        || tab
            .workspace_slots
            .iter()
            .any(|slot| slot.role_id.is_some() || slot.web.is_some())
}

/// Rebuilds a saved Workspace tab's layout snapshot from the current Workspace
/// definition, which restore treats as authoritative for slot content and zoom.
/// Restore applies saved geometry by stable slot id, so every slot that still
/// exists keeps its saved rect and restores exactly as the old snapshot would.
fn rebuild_workspace_tab_snapshot(
    tab: &mut GameWindowTabRecord,
    saved: &GameWindowTabRecord,
    workspace: &StateLaunchWorkspaceRecord,
    deleted_roles: &HashSet<&str>,
) {
    tab.workspace_slots = workspace
        .slots
        .iter()
        .map(|slot| {
            let mut slot = slot.clone();
            if slot
                .role_id
                .as_deref()
                .is_some_and(|role_id| deleted_roles.contains(role_id))
            {
                slot.role_id = None;
            }
            if slot.role_id.is_none() && slot.web.is_none() {
                slot.browser_zoom_percent = None;
            }
            if let Some(rect) = saved
                .workspace_slots
                .iter()
                .find(|saved_slot| saved_slot.id == slot.id)
                .map(|saved_slot| &saved_slot.rect)
                .or_else(|| {
                    saved
                        .role_slots
                        .iter()
                        .find(|saved_slot| saved_slot.slot_id == slot.id)
                        .map(|saved_slot| &saved_slot.rect)
                })
            {
                slot.rect = rect.clone();
            }
            slot
        })
        .collect();
    tab.role_slots = tab
        .workspace_slots
        .iter()
        .filter_map(|slot| {
            slot.role_id
                .as_ref()
                .map(|role_id| GameWindowRoleSlotRecord {
                    slot_id: slot.id.clone(),
                    role_id: role_id.clone(),
                    rect: slot.rect.clone(),
                    browser_zoom_percent: slot.browser_zoom_percent,
                })
        })
        .collect();
}

pub fn set_workspace_role_browser_zoom(
    workspaces: &mut [StateLaunchWorkspaceRecord],
    workspace_id: &str,
    role_id: &str,
    browser_zoom_percent: f64,
) -> CoreResult<Option<StateLaunchWorkspaceRecord>> {
    let Some(workspace) = workspaces
        .iter_mut()
        .find(|workspace| workspace.id == workspace_id)
    else {
        return Ok(None);
    };
    let Some(slot) = workspace
        .slots
        .iter_mut()
        .find(|slot| slot.role_id.as_deref() == Some(role_id))
    else {
        return Ok(None);
    };
    let browser_zoom_percent = normalize_workspace_slot_zoom(browser_zoom_percent)?;
    if slot.browser_zoom_percent != Some(browser_zoom_percent) {
        slot.browser_zoom_percent = Some(browser_zoom_percent);
        workspace.updated_at = chrono::Utc::now().to_rfc3339();
    }
    Ok(Some(workspace.clone()))
}

pub fn create_macro(
    macros: &mut Vec<StateMacroRecord>,
    input: MacroCreateInputRecord,
) -> CoreResult<StateMacroRecord> {
    let now = chrono::Utc::now().to_rfc3339();
    let execution_mode = input.execution_mode;
    let trigger = input.trigger.map(normalize_macro_trigger).transpose()?;
    let shortcut_source_scope = normalize_macro_shortcut_source_scope(
        input.shortcut_source_scope,
        trigger.is_some(),
        execution_mode == Some(crate::model::MacroExecutionMode::SourceRole),
    )?;
    let macro_record = StateMacroRecord {
        tags: normalize_tags(input.tags)?,
        execution_mode,
        id: Uuid::new_v4().to_string(),
        enabled: input.enabled.unwrap_or(true),
        activation_mode: Some(normalize_macro_activation_mode(input.activation_mode)),
        name: normalize_name(&input.name, "MACRO_NAME_REQUIRED", "MACRO_NAME_TOO_LONG")?,
        role_ids: if execution_mode == Some(crate::model::MacroExecutionMode::SourceRole) { Vec::new() } else { normalize_macro_role_ids(input.role_ids)? },
        shortcut_source_scope,
        trigger,
        repeat: normalize_macro_repeat(input.repeat)?,
        steps: normalize_macro_steps(input.steps)?,
        created_at: now.clone(),
        updated_at: now,
    };
    validate_macro_candidate(macros, &macro_record, None)?;
    let mut next = macros.clone();
    next.push(macro_record.clone());
    validate_macro_records_graph(&next)?;
    macros.push(macro_record.clone());
    Ok(macro_record)
}

/// Applies unsaved editor content to a copy of the stored Macros, with the same
/// validation as a save, and limits it to one round. A trial is never started by
/// its trigger, so neither a hold nor a shortcut conflict can refuse it.
pub(crate) fn macro_trial_records(
    mut macros: Vec<StateMacroRecord>,
    macro_id: Option<&str>,
    input: MacroCreateInputRecord,
) -> CoreResult<(Vec<StateMacroRecord>, String)> {
    // Without a trigger the validated scope falls back to the execution roles, but
    // the trial still starts from the source the editor selected.
    let selected_sources = input.shortcut_source_scope.clone().filter(|scope| {
        input.trigger.is_some() && matches!(scope, MacroShortcutSourceScope::SelectedRoles { .. })
    });
    let id = match macro_id {
        Some(id) => {
            update_macro(
                &mut macros,
                id,
                MacroUpdateInputRecord {
                    execution_mode: input.execution_mode,
                    activation_mode: Some(MacroActivationMode::Press),
                    set_trigger: true,
                    name: Some(input.name),
                    role_ids: Some(input.role_ids),
                    shortcut_source_scope: input.shortcut_source_scope,
                    steps: Some(input.steps),
                    ..MacroUpdateInputRecord::default()
                },
            )?
            .id
        }
        None => {
            create_macro(
                &mut macros,
                MacroCreateInputRecord {
                    activation_mode: Some(MacroActivationMode::Press),
                    trigger: None,
                    ..input
                },
            )?
            .id
        }
    };
    if let Some(record) = macros.iter_mut().find(|record| record.id == id) {
        record.enabled = true;
        record.repeat = MacroRepeat::Once;
        if let Some(scope) = selected_sources
            && record.execution_mode != Some(crate::model::MacroExecutionMode::SourceRole)
        {
            record.shortcut_source_scope = scope;
        }
    }
    Ok((macros, id))
}

pub fn update_macro(
    macros: &mut [StateMacroRecord],
    id: &str,
    input: MacroUpdateInputRecord,
) -> CoreResult<StateMacroRecord> {
    let index = macros
        .iter()
        .position(|item| item.id == id)
        .ok_or_else(|| domain("MACRO_NOT_FOUND", "Macro not found."))?;
    let current = macros[index].clone();
    let execution_mode = input.execution_mode.or(current.execution_mode);
    let trigger = if input.set_trigger {
        input.trigger.map(normalize_macro_trigger).transpose()?
    } else {
        current.trigger.clone()
    };
    // Deleting the last selected source of a source-role Macro deliberately
    // keeps an empty selection until the user picks new sources. Unrelated
    // updates such as enable/disable or rename must not be rejected for it.
    let retains_cleared_sources = input.shortcut_source_scope.is_none()
        && execution_mode == Some(crate::model::MacroExecutionMode::SourceRole)
        && matches!(
            &current.shortcut_source_scope,
            MacroShortcutSourceScope::SelectedRoles { role_ids } if role_ids.is_empty()
        );
    let shortcut_source_scope = if retains_cleared_sources {
        current.shortcut_source_scope.clone()
    } else {
        normalize_macro_shortcut_source_scope(
            input
                .shortcut_source_scope
                .or_else(|| Some(current.shortcut_source_scope.clone())),
            trigger.is_some(),
            execution_mode == Some(crate::model::MacroExecutionMode::SourceRole),
        )?
    };
    let macro_record = StateMacroRecord {
        tags: match input.tags {
            Some(tags) => normalize_tags(Some(tags))?,
            None => current.tags.clone(),
        },
        execution_mode,
        id: current.id.clone(),
        enabled: input.enabled.unwrap_or(current.enabled),
        activation_mode: input
            .activation_mode
            .map(|mode| Some(normalize_macro_activation_mode(Some(mode))))
            .unwrap_or(current.activation_mode),
        name: input
            .name
            .as_deref()
            .map(|name| normalize_name(name, "MACRO_NAME_REQUIRED", "MACRO_NAME_TOO_LONG"))
            .transpose()?
            .unwrap_or_else(|| current.name.clone()),
        role_ids: if execution_mode == Some(crate::model::MacroExecutionMode::SourceRole) { Vec::new() } else { input
            .role_ids
            .map(normalize_macro_role_ids)
            .transpose()?
            .unwrap_or_else(|| current.role_ids.clone()) },
        shortcut_source_scope,
        trigger,
        repeat: input
            .repeat
            .map(|repeat| normalize_macro_repeat(Some(repeat)))
            .transpose()?
            .unwrap_or_else(|| current.repeat.clone()),
        steps: input
            .steps
            .map(normalize_macro_steps)
            .transpose()?
            .unwrap_or_else(|| current.steps.clone()),
        created_at: current.created_at,
        updated_at: chrono::Utc::now().to_rfc3339(),
    };
    validate_macro_candidate(macros, &macro_record, Some(id))?;
    let mut next = macros.to_vec();
    next[index] = macro_record.clone();
    validate_macro_records_graph(&next)?;
    macros[index] = macro_record.clone();
    Ok(macro_record)
}

pub fn delete_macro(macros: &mut Vec<StateMacroRecord>, id: &str) -> CoreResult<()> {
    if !macros.iter().any(|item| item.id == id) {
        return Err(domain("MACRO_NOT_FOUND", "Macro not found."));
    }
    let referrers = macro_referrer_names(macros, id, &HashSet::new());
    if !referrers.is_empty() {
        return Err(domain(
            "MACRO_IN_USE",
            &format!("Macro is used by: {}.", referrers.join(", ")),
        ));
    }
    macros.retain(|item| item.id != id);
    Ok(())
}

type MacroBulkDeleteResult = (Vec<String>, Vec<(String, String, Vec<String>)>);

pub fn delete_macros(macros: &mut Vec<StateMacroRecord>, ids: &[String]) -> MacroBulkDeleteResult {
    let requested = ids
        .iter()
        .cloned()
        .collect::<std::collections::BTreeSet<_>>();
    let existing = macros
        .iter()
        .map(|item| item.id.clone())
        .collect::<HashSet<_>>();
    let mut deletable = requested
        .iter()
        .filter(|id| existing.contains(*id))
        .cloned()
        .collect::<HashSet<_>>();
    loop {
        let before = deletable.len();
        for id in deletable.clone() {
            if !macro_referrer_names(macros, &id, &deletable).is_empty() {
                deletable.remove(&id);
            }
        }
        if deletable.len() == before {
            break;
        }
    }
    let deleted = requested
        .iter()
        .filter(|id| deletable.contains(*id))
        .cloned()
        .collect::<Vec<_>>();
    let skipped = requested
        .iter()
        .filter(|id| !deletable.contains(*id))
        .map(|id| {
            if existing.contains(id) {
                (
                    id.clone(),
                    "in_use".to_owned(),
                    macro_referrer_names(macros, id, &deletable),
                )
            } else {
                (id.clone(), "not_found".to_owned(), Vec::new())
            }
        })
        .collect();
    macros.retain(|item| !deletable.contains(&item.id));
    (deleted, skipped)
}

/// Clears `role_id` from every Macro assignment and shortcut source and returns
/// the indexes of the Macros that changed, so persistence rewrites only those.
pub fn clear_macro_role(macros: &mut [StateMacroRecord], role_id: &str) -> Vec<usize> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut changed_indexes = Vec::new();
    for (index, macro_record) in macros.iter_mut().enumerate() {
        let before_role_ids = macro_record.role_ids.clone();
        let before_scope = macro_record.shortcut_source_scope.clone();
        let before_trigger = macro_record.trigger.clone();
        let before_activation_mode = macro_record.activation_mode;
        macro_record.role_ids.retain(|id| id != role_id);
        let removed_last_selected_source = if let MacroShortcutSourceScope::SelectedRoles {
            role_ids,
        } = &mut macro_record.shortcut_source_scope
        {
            let was_source = role_ids.iter().any(|id| id == role_id);
            role_ids.retain(|id| id != role_id);
            was_source && role_ids.is_empty()
        } else {
            false
        };
        if removed_last_selected_source {
            macro_record.trigger = None;
            if macro_record.execution_mode != Some(crate::model::MacroExecutionMode::SourceRole) { macro_record.shortcut_source_scope = MacroShortcutSourceScope::AllExecutionRoles; }
            if macro_record.activation_mode == Some(MacroActivationMode::Hold) {
                macro_record.activation_mode = Some(MacroActivationMode::Press);
            }
        }
        if macro_record.role_ids != before_role_ids
            || macro_record.shortcut_source_scope != before_scope
            || macro_record.trigger != before_trigger
            || macro_record.activation_mode != before_activation_mode
        {
            macro_record.updated_at = now.clone();
            changed_indexes.push(index);
        }
    }
    changed_indexes
}

pub(crate) fn normalize_workspace_template(value: Option<&str>) -> CoreResult<String> {
    let value = value.unwrap_or("two_columns");
    if matches!(
        value,
        "single"
            | "two_columns"
            | "three_columns"
            | "main_left_stack_right"
            | "main_right_stack_left"
            | "main_center_side_stacks"
            | "three_top_two_bottom"
            | "two_top_three_bottom"
            | "quad"
            | "four_columns"
            | "six_grid"
            | "eight_grid"
            | "nine_grid"
    ) {
        Ok(value.to_owned())
    } else {
        Err(domain(
            "WORKSPACE_TEMPLATE_INVALID",
            "Launch workspace layout is invalid.",
        ))
    }
}

fn workspace_template_slot_count(template: &str) -> usize {
    match template {
        "single" => 1,
        "two_columns" => 2,
        "three_columns" | "main_left_stack_right" | "main_right_stack_left" => 3,
        "quad" | "four_columns" => 4,
        "main_center_side_stacks" | "three_top_two_bottom" | "two_top_three_bottom" => 5,
        "six_grid" => 6,
        "eight_grid" => 8,
        "nine_grid" => 9,
        _ => unreachable!("workspace template was normalized"),
    }
}
