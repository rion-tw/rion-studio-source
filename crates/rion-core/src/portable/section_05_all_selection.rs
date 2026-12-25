fn all_selection() -> PortableDataSelectionRecord {
    PortableDataSelectionRecord {
        games: true,
        roles: true,
        launch_workspaces: true,
        game_windows: true,
        macros: true,
        preferences: true,
    }
}

fn normalize_selection(mut selection: PortableDataSelectionRecord) -> PortableDataSelectionRecord {
    if selection.launch_workspaces || selection.game_windows || selection.macros {
        selection.roles = true;
    }
    if selection.game_windows {
        selection.launch_workspaces = true;
    }
    if selection.roles {
        selection.games = true;
    }
    selection
}

fn effective_selection(
    data: &PortableDataRecord,
    selection: &PortableDataSelectionRecord,
) -> PortableDataSelectionRecord {
    PortableDataSelectionRecord {
        games: selection.games && !data.games.is_empty(),
        roles: selection.roles && !data.roles.is_empty(),
        launch_workspaces: selection.launch_workspaces && !data.launch_workspaces.is_empty(),
        game_windows: selection.game_windows && !data.game_windows.is_empty(),
        macros: selection.macros && !data.macros.is_empty(),
        preferences: selection.preferences && data.preferences.is_some(),
    }
}

fn ensure_selected_content(
    data: &PortableDataRecord,
    selection: &PortableDataSelectionRecord,
) -> CoreResult<()> {
    let effective = effective_selection(data, selection);
    if effective.games
        || effective.roles
        || effective.launch_workspaces
        || effective.game_windows
        || effective.macros
        || effective.preferences
    {
        Ok(())
    } else {
        Err(CoreError::Domain {
            code: "PORTABLE_SELECTION_EMPTY",
            message: "Select at least one available data category.".to_owned(),
        })
    }
}

fn validate_preferences(preferences: Option<&PortablePreferencesRecord>) -> CoreResult<()> {
    let Some(preferences) = preferences else {
        return Ok(());
    };
    if preferences
        .language
        .as_deref()
        .is_some_and(|language| !matches!(language, "en" | "zh-TW" | "zh-CN" | "ja"))
        || preferences
            .theme_mode
            .as_deref()
            .is_some_and(|theme| !matches!(theme, "system" | "light" | "dark"))
    {
        return Err(invalid("portable preferences are invalid"));
    }
    if let Some(settings) = &preferences.game_browser_settings {
        validate_game_browser_settings(settings)?;
    }
    if let Some(settings) = &preferences.macro_settings {
        validate_macro_settings(settings)?;
    }
    Ok(())
}

fn processed_count(summary: &crate::model::PortableImportOperationSummaryRecord) -> u32 {
    summary.create + summary.update + summary.unchanged
}

fn warning(
    code: &str,
    item_name: Option<String>,
    replacement_name: Option<String>,
    count: Option<u32>,
) -> PortableImportWarningRecord {
    PortableImportWarningRecord {
        code: code.to_owned(),
        item_name,
        replacement_name,
        count,
    }
}

fn reserve_import_name(name: &str, used: &mut HashSet<String>) -> CoreResult<String> {
    let normalized = name.trim();
    if used.insert(normalize_name_key(normalized)) {
        return Ok(normalized.to_owned());
    }
    for index in 1..10_000 {
        let suffix = if index == 1 {
            " (Imported)".to_owned()
        } else {
            format!(" (Imported {index})")
        };
        let max_base = 80_usize.saturating_sub(suffix.chars().count()).max(1);
        let base = normalized.chars().take(max_base).collect::<String>();
        let candidate = format!("{}{suffix}", base.trim());
        if used.insert(normalize_name_key(&candidate)) {
            return Ok(candidate);
        }
    }
    Err(CoreError::Domain {
        code: "PORTABLE_NAME_CONFLICT",
        message: "Unable to create a unique imported name.".to_owned(),
    })
}

fn builtin_by_key(key: &str) -> Option<&'static BuiltinGameDefinition> {
    BUILTIN_GAMES.iter().find(|game| game.key == key)
}

fn portable_game(game: &StateGameRecord) -> PortableGameRecord {
    PortableGameRecord {
        id: game.id.clone(),
        inferred: None,
        source: game.source.clone(),
        builtin_key: game.builtin_key.clone(),
        name: game.name.clone(),
        icon_image_data_url: game.icon_image_data_url.clone(),
        cover_image_data_url: game.cover_image_data_url.clone(),
        default_launch_url: game.default_launch_url.clone(),
    }
}

fn portable_role(role: &StateRoleRecord) -> PortableRoleRecord {
    PortableRoleRecord {
        tags: role.tags.clone(),
        page_settings: role.page_settings.clone(),
        id: role.id.clone(),
        game_id: Some(role.game_id.clone()),
        game_recovered: None,
        name: role.name.clone(),
        launch_url: role.launch_url.clone(),
        notes: role.notes.clone(),
        cover_image_data_url: role.cover_image_data_url.clone(),
        cover_image_dominant_color: role.cover_image_dominant_color.clone(),
    }
}

fn portable_workspace(workspace: &StateLaunchWorkspaceRecord) -> PortableLaunchWorkspaceRecord {
    PortableLaunchWorkspaceRecord {
        id: workspace.id.clone(),
        name: workspace.name.clone(),
        template: workspace.template.clone(),
        slots: workspace.slots.clone(),
    }
}

fn portable_game_window(window: &StateGameWindowRecord) -> PortableGameWindowRecord {
    PortableGameWindowRecord {
        id: window.id.clone(),
        name: window.name.clone(),
        target_display: window.target_display.clone(),
        placement: window.placement.clone(),
        tabs: window.tabs.clone(),
        active_tab_id: window.active_tab_id.clone(),
    }
}

fn portable_macro(macro_record: &StateMacroRecord) -> PortableMacroRecord {
    let mut role_ids = macro_record.role_ids.clone();
    role_ids.sort();
    let mut shortcut_source_scope = macro_record.shortcut_source_scope.clone();
    if let MacroShortcutSourceScope::SelectedRoles { role_ids } = &mut shortcut_source_scope {
        role_ids.sort();
    }
    PortableMacroRecord {
        tags: macro_record.tags.clone(),
        execution_mode: macro_record.execution_mode,
        id: macro_record.id.clone(),
        enabled: macro_record.enabled,
        activation_mode: macro_record
            .activation_mode
            .unwrap_or_default(),
        name: macro_record.name.clone(),
        role_ids,
        shortcut_source_scope,
        trigger: macro_record.trigger.clone(),
        repeat: macro_record.repeat.clone(),
        steps: macro_record.steps.clone(),
    }
}

fn game_equivalent(left: &StateGameRecord, right: &StateGameRecord) -> CoreResult<bool> {
    json_equal(&portable_game(left), &portable_game(right))
}

fn role_equivalent(left: &StateRoleRecord, right: &StateRoleRecord) -> CoreResult<bool> {
    json_equal(&portable_role(left), &portable_role(right))
}

fn workspace_equivalent(
    left: &StateLaunchWorkspaceRecord,
    right: &StateLaunchWorkspaceRecord,
) -> CoreResult<bool> {
    json_equal(&portable_workspace(left), &portable_workspace(right))
}

fn game_window_equivalent(
    left: &StateGameWindowRecord,
    right: &StateGameWindowRecord,
) -> CoreResult<bool> {
    json_equal(&portable_game_window(left), &portable_game_window(right))
}

fn macro_equivalent(left: &StateMacroRecord, right: &StateMacroRecord) -> CoreResult<bool> {
    json_equal(&portable_macro(left), &portable_macro(right))
}

fn json_equal<T: serde::Serialize>(left: &T, right: &T) -> CoreResult<bool> {
    let left =
        serde_json::to_value(left).map_err(|error| CoreError::Internal(error.to_string()))?;
    let right =
        serde_json::to_value(right).map_err(|error| CoreError::Internal(error.to_string()))?;
    Ok(left == right)
}

fn role_identity(game_id: &str, name: &str) -> String {
    format!("{game_id}\0{}", normalize_name_key(name))
}

fn assert_unique_role_names(roles: &[StateRoleRecord]) -> CoreResult<()> {
    let mut seen = HashSet::new();
    if roles
        .iter()
        .any(|role| !seen.insert(role_identity(&role.game_id, &role.name)))
    {
        Err(role_name_conflict())
    } else {
        Ok(())
    }
}

fn role_name_conflict() -> CoreError {
    CoreError::Domain {
        code: "PORTABLE_ROLE_NAME_CONFLICT",
        message: "Multiple roles share a name in the same game. Rename or remove duplicates before importing."
            .to_owned(),
    }
}

fn role_game_missing() -> CoreError {
    CoreError::Domain {
        code: "PORTABLE_ROLE_GAME_MISSING",
        message: "Imported role game is unavailable.".to_owned(),
    }
}

fn import_expired() -> CoreError {
    CoreError::Domain {
        code: "PORTABLE_IMPORT_EXPIRED",
        message: "Portable import session expired. Choose the JSON file again.".to_owned(),
    }
}

fn macro_identity(name: &str, role_ids: &[String]) -> String {
    let mut role_ids = role_ids.to_vec();
    role_ids.sort();
    format!("{}\0{}", normalize_name_key(name), role_ids.join("\0"))
}

fn resolution_conflict_id(resolution: &PortableMacroConflictResolutionRecord) -> &str {
    match resolution {
        PortableMacroConflictResolutionRecord::Update { conflict_id, .. }
        | PortableMacroConflictResolutionRecord::Copy { conflict_id }
        | PortableMacroConflictResolutionRecord::Skip { conflict_id } => conflict_id,
    }
}

fn portable_conflict(
    conflict_id: &str,
    source: &PortableMacroRecord,
    role_ids: &[String],
    candidates: &[StateMacroRecord],
    roles: &[StateRoleRecord],
) -> PortableMacroConflictRecord {
    let role_names = roles
        .iter()
        .map(|role| (role.id.as_str(), role.name.as_str()))
        .collect::<HashMap<_, _>>();
    let names = |ids: &[String]| {
        ids.iter()
            .map(|id| {
                role_names
                    .get(id.as_str())
                    .copied()
                    .unwrap_or(id)
                    .to_owned()
            })
            .collect()
    };
    PortableMacroConflictRecord {
        id: conflict_id.to_owned(),
        macro_id: source.id.clone(),
        name: source.name.clone(),
        role_names: names(role_ids),
        candidates: candidates
            .iter()
            .map(|candidate| PortableMacroConflictCandidateRecord {
                id: candidate.id.clone(),
                name: candidate.name.clone(),
                role_names: names(&candidate.role_ids),
                step_count: candidate.steps.len() as u32,
                trigger: candidate.trigger.clone(),
                updated_at: candidate.updated_at.clone(),
            })
            .collect(),
    }
}

fn remap_macro_step(
    step: MacroStepDefinition,
    id_map: &HashMap<String, String>,
) -> CoreResult<MacroStepDefinition> {
    match step {
        MacroStepDefinition::Macro {
            id,
            disabled,
            macro_id,
            call_mode,
        } => Ok(MacroStepDefinition::Macro {
            id,
            disabled,
            macro_id: id_map
                .get(&macro_id)
                .cloned()
                .ok_or_else(|| CoreError::Domain {
                    code: "PORTABLE_MACRO_DEPENDENCY_INVALID",
                    message: "Imported macro dependencies are invalid.".to_owned(),
                })?,
            call_mode,
        }),
        other => Ok(other),
    }
}

fn validate_macro_records(macros: &[StateMacroRecord]) -> CoreResult<()> {
    validate_macro_steps_graph(
        macros
            .iter()
            .map(|record| (record.id.as_str(), record.steps.as_slice())),
    )
}

/// The given Macros and every Macro that calls one of them at any depth, in
/// collection order.
fn macros_affected_by(macros: &[StateMacroRecord], changed_ids: &[String]) -> Vec<String> {
    let mut callers = HashMap::<&str, Vec<&str>>::new();
    for record in macros {
        for step in &record.steps {
            if let MacroStepDefinition::Macro { macro_id, .. } = step {
                callers.entry(macro_id).or_default().push(&record.id);
            }
        }
    }
    let mut affected = HashSet::new();
    let mut pending = changed_ids.iter().map(String::as_str).collect::<Vec<_>>();
    while let Some(id) = pending.pop() {
        if affected.insert(id) {
            pending.extend(callers.get(id).into_iter().flatten());
        }
    }
    macros
        .iter()
        .filter(|record| affected.contains(record.id.as_str()))
        .map(|record| record.id.clone())
        .collect()
}

fn triggers_equal(left: &MacroTrigger, right: &MacroTrigger) -> bool {
    left == right
}

fn roles_overlap(left: &[String], right: &[String]) -> bool {
    let right = right.iter().collect::<HashSet<_>>();
    left.iter().any(|role_id| right.contains(role_id))
}

fn invalid(message: impl Into<String>) -> CoreError {
    CoreError::InvalidInput(message.into())
}

fn portable_macro_dependency_invalid() -> CoreError {
    CoreError::Domain {
        code: "PORTABLE_MACRO_DEPENDENCY_INVALID",
        message: "Imported macro dependencies are invalid.".to_owned(),
    }
}
