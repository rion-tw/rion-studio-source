pub fn validate_display_target(mut target: DisplayTargetRecord) -> CoreResult<DisplayTargetRecord> {
    const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;
    if target.id == -1 || !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&target.id) {
        return Err(display_target_error());
    }
    if let Some(fingerprint) = &mut target.fingerprint {
        fingerprint.label = fingerprint.label.trim().to_owned();
        let bounds = &fingerprint.bounds;
        if bounds.width <= 0
            || bounds.height <= 0
            || fingerprint.resolution.width == 0
            || fingerprint.resolution.height == 0
            || !fingerprint.scale_factor.is_finite()
            || fingerprint.scale_factor <= 0.0
        {
            return Err(display_target_error());
        }
    }
    Ok(target)
}

fn display_target_error() -> CoreError {
    domain("DISPLAY_TARGET_INVALID", "Display target is invalid.")
}

fn workspace_slot_to_input(slot: StateWorkspaceSlotRecord) -> WorkspaceSlotInputRecord {
    WorkspaceSlotInputRecord {
        id: Some(slot.id),
        role_id: slot.role_id,
        web: slot.web,
        browser_zoom_percent: slot.browser_zoom_percent,
        rect: Some(slot.rect),
    }
}

pub(crate) fn normalize_workspace_slots(
    template: &str,
    input: Vec<WorkspaceSlotInputRecord>,
) -> CoreResult<Vec<StateWorkspaceSlotRecord>> {
    if input.len() > 9 {
        return Err(domain(
            "WORKSPACE_TOO_MANY_SLOTS",
            "Launch workspace can contain at most 9 slots.",
        ));
    }
    let count = workspace_template_slot_count(template);
    if input.iter().skip(count).any(|slot| {
        slot.role_id
            .as_deref()
            .is_some_and(|role_id| !role_id.trim().is_empty())
            || slot.web.is_some()
    }) {
        return Err(domain(
            "WORKSPACE_SLOT_OUTSIDE_LAYOUT",
            "Launch workspace content is outside the selected layout.",
        ));
    }
    let defaults = default_workspace_rects(template);
    // Slot ids are the stable identity that saved layouts, Web navigation, and
    // the stored-record validator key on, so they must be unique. Explicit ids
    // may not repeat; a generated fallback skips ids that are already claimed.
    let mut slot_ids = HashSet::new();
    let explicit_ids = input
        .iter()
        .take(count)
        .map(|slot| {
            slot.id
                .as_deref()
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
        })
        .collect::<Vec<_>>();
    for id in explicit_ids.iter().flatten() {
        if !slot_ids.insert(id.clone()) {
            return Err(domain(
                "WORKSPACE_SLOT_ID_DUPLICATE",
                "Launch workspace slot ids must be unique.",
            ));
        }
    }
    let mut roles = HashSet::new();
    let mut slots = (0..count)
        .map(|index| {
            let source = input.get(index).cloned().unwrap_or_default();
            let id = explicit_ids
                .get(index)
                .cloned()
                .flatten()
                .unwrap_or_else(|| {
                    let mut ordinal = index + 1;
                    while slot_ids.contains(&format!("slot-{ordinal}")) {
                        ordinal += 1;
                    }
                    let id = format!("slot-{ordinal}");
                    slot_ids.insert(id.clone());
                    id
                });
            let role_id = source.role_id.and_then(|role_id| {
                let role_id = role_id.trim().to_owned();
                (!role_id.is_empty()).then_some(role_id)
            });
            if let Some(role_id) = &role_id
                && !roles.insert(role_id.clone())
            {
                return Err(domain(
                    "WORKSPACE_ROLE_DUPLICATE",
                    "A role can only appear once in a launch workspace.",
                ));
            }
            let web = source.web.map(normalize_workspace_web).transpose()?;
            if role_id.is_some() && web.is_some() {
                return Err(domain(
                    "WORKSPACE_SLOT_CONTENT_CONFLICT",
                    "A launch workspace slot cannot contain both a role and a web app.",
                ));
            }
            let browser_zoom_percent = if role_id.is_some() || web.is_some() {
                source
                    .browser_zoom_percent
                    .map(normalize_workspace_slot_zoom)
                    .transpose()?
            } else {
                None
            };
            Ok(StateWorkspaceSlotRecord {
                id,
                role_id,
                web,
                browser_zoom_percent,
                rect: normalize_workspace_rect(source.rect, defaults[index].clone())?,
            })
        })
        .collect::<CoreResult<Vec<_>>>()?;
    let rects = normalize_rect_edges(
        &slots
            .iter()
            .map(|slot| LayoutRect {
                x: slot.rect.x,
                y: slot.rect.y,
                width: slot.rect.width,
                height: slot.rect.height,
            })
            .collect::<Vec<_>>(),
    );
    for (slot, rect) in slots.iter_mut().zip(rects) {
        slot.rect = StateNormalizedRectRecord {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
        };
    }
    Ok(slots)
}

/// Applies the `normalize_workspace_slots` zoom rule to persisted slots: browser
/// zoom belongs to Role or Web content, so an empty slot carries none. Older
/// role removals cleared only the role identity and can have left zoom behind.
pub(crate) fn discard_empty_workspace_slot_zoom(slots: &mut [StateWorkspaceSlotRecord]) {
    for slot in slots {
        if slot.role_id.is_none() && slot.web.is_none() {
            slot.browser_zoom_percent = None;
        }
    }
}

fn normalize_workspace_web(
    web: WorkspaceWebContentRecord,
) -> CoreResult<WorkspaceWebContentRecord> {
    Ok(WorkspaceWebContentRecord {
        last_url: web
            .last_url
            .as_deref()
            .map(normalize_workspace_web_last_url)
            .transpose()?,
    })
}

pub(crate) fn normalize_workspace_web_last_url(value: &str) -> CoreResult<String> {
    let value = value.trim();
    if value.is_empty() || value.len() > 2_048 {
        return Err(domain(
            "WORKSPACE_WEB_URL_INVALID",
            "Workspace Web URL must use HTTP or HTTPS.",
        ));
    }
    let url = Url::parse(value).map_err(|_| {
        domain(
            "WORKSPACE_WEB_URL_INVALID",
            "Workspace Web URL must use HTTP or HTTPS.",
        )
    })?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(domain(
            "WORKSPACE_WEB_URL_INVALID",
            "Workspace Web URL must use credential-free HTTP or HTTPS.",
        ));
    }
    Ok(url.to_string())
}

fn normalize_workspace_slot_zoom(value: f64) -> CoreResult<f64> {
    if value.is_finite() && (25.0..=500.0).contains(&value) {
        Ok(value)
    } else {
        Err(domain(
            "WORKSPACE_BROWSER_ZOOM_INVALID",
            "Launch workspace role browser zoom is invalid.",
        ))
    }
}

fn normalize_workspace_rect(
    value: Option<StateNormalizedRectRecord>,
    fallback: StateNormalizedRectRecord,
) -> CoreResult<StateNormalizedRectRecord> {
    let value = value.unwrap_or(fallback);
    if [value.x, value.y, value.width, value.height]
        .iter()
        .any(|value| !value.is_finite() || !(0.0..=1.0).contains(value))
        || value.width < 0.12
        || value.height < 0.12
        || value.x + value.width > 1.0001
        || value.y + value.height > 1.0001
    {
        Err(domain(
            "WORKSPACE_RECT_INVALID",
            "Launch workspace slot rectangle is invalid.",
        ))
    } else {
        Ok(value)
    }
}

fn default_workspace_rects(template: &str) -> Vec<StateNormalizedRectRecord> {
    fn rect(x: f64, y: f64, width: f64, height: f64) -> StateNormalizedRectRecord {
        StateNormalizedRectRecord {
            x,
            y,
            width,
            height,
        }
    }
    fn columns(count: usize) -> Vec<StateNormalizedRectRecord> {
        (0..count)
            .map(|index| rect(index as f64 / count as f64, 0.0, 1.0 / count as f64, 1.0))
            .collect()
    }
    fn grid(columns: usize, rows: usize) -> Vec<StateNormalizedRectRecord> {
        (0..columns * rows)
            .map(|index| {
                rect(
                    (index % columns) as f64 / columns as f64,
                    (index / columns) as f64 / rows as f64,
                    1.0 / columns as f64,
                    1.0 / rows as f64,
                )
            })
            .collect()
    }
    fn split(top: usize, bottom: usize) -> Vec<StateNormalizedRectRecord> {
        columns(top)
            .into_iter()
            .map(|mut value| {
                value.height = 0.5;
                value
            })
            .chain(columns(bottom).into_iter().map(|mut value| {
                value.y = 0.5;
                value.height = 0.5;
                value
            }))
            .collect()
    }
    match template {
        "single" => vec![rect(0.0, 0.0, 1.0, 1.0)],
        "two_columns" => columns(2),
        "three_columns" => columns(3),
        "main_left_stack_right" => vec![
            rect(0.0, 0.0, 0.5, 1.0),
            rect(0.5, 0.0, 0.5, 0.5),
            rect(0.5, 0.5, 0.5, 0.5),
        ],
        "main_right_stack_left" => vec![
            rect(0.5, 0.0, 0.5, 1.0),
            rect(0.0, 0.0, 0.5, 0.5),
            rect(0.0, 0.5, 0.5, 0.5),
        ],
        "main_center_side_stacks" => vec![
            rect(0.3, 0.0, 0.4, 1.0),
            rect(0.0, 0.0, 0.3, 0.5),
            rect(0.0, 0.5, 0.3, 0.5),
            rect(0.7, 0.0, 0.3, 0.5),
            rect(0.7, 0.5, 0.3, 0.5),
        ],
        "three_top_two_bottom" => split(3, 2),
        "two_top_three_bottom" => split(2, 3),
        "quad" => grid(2, 2),
        "four_columns" => columns(4),
        "six_grid" => grid(3, 2),
        "eight_grid" => grid(4, 2),
        "nine_grid" => grid(3, 3),
        _ => unreachable!("workspace template was normalized"),
    }
}

fn normalize_macro_activation_mode(value: Option<MacroActivationMode>) -> MacroActivationMode {
    value.unwrap_or_default()
}

fn normalize_macro_role_ids(role_ids: Vec<String>) -> CoreResult<Vec<String>> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for role_id in role_ids {
        let role_id = role_id.trim().to_owned();
        if role_id.is_empty() {
            return Err(domain(
                "MACRO_ROLE_ID_INVALID",
                "Macro role assignment is invalid.",
            ));
        }
        if seen.insert(role_id.clone()) {
            normalized.push(role_id);
        }
    }
    Ok(normalized)
}

fn normalize_macro_shortcut_source_scope(
    scope: Option<MacroShortcutSourceScope>,
    has_trigger: bool,
    uses_source_role: bool,
) -> CoreResult<MacroShortcutSourceScope> {
    if !has_trigger && !uses_source_role {
        return Ok(MacroShortcutSourceScope::AllExecutionRoles);
    }
    match scope.unwrap_or_default() {
        MacroShortcutSourceScope::AllRoles if uses_source_role => {
            Ok(MacroShortcutSourceScope::AllRoles)
        }
        MacroShortcutSourceScope::AllRoles => Err(domain(
            "MACRO_SOURCE_SCOPE_INVALID",
            "All roles requires source-role execution.",
        )),
        MacroShortcutSourceScope::AllExecutionRoles if uses_source_role => {
            Ok(MacroShortcutSourceScope::AllRoles)
        }
        MacroShortcutSourceScope::AllExecutionRoles => {
            Ok(MacroShortcutSourceScope::AllExecutionRoles)
        }
        MacroShortcutSourceScope::SelectedRoles { role_ids } => {
            let role_ids = normalize_macro_role_ids(role_ids)?;
            if role_ids.is_empty() {
                return Err(domain(
                    "MACRO_SHORTCUT_SOURCE_REQUIRED",
                    "A shortcut with selected source roles requires at least one role.",
                ));
            }
            Ok(MacroShortcutSourceScope::SelectedRoles { role_ids })
        }
    }
}

pub(crate) fn macro_shortcut_source_role_ids<'a>(
    scope: &'a MacroShortcutSourceScope,
    execution_role_ids: &'a [String],
) -> &'a [String] {
    match scope {
        MacroShortcutSourceScope::AllRoles => &[],
        MacroShortcutSourceScope::AllExecutionRoles => execution_role_ids,
        MacroShortcutSourceScope::SelectedRoles { role_ids } => role_ids,
    }
}

pub(crate) fn macro_shortcut_source_contains(
    scope: &MacroShortcutSourceScope,
    execution_role_ids: &[String],
    role_id: &str,
) -> bool {
    matches!(scope, MacroShortcutSourceScope::AllRoles)
        || macro_shortcut_source_role_ids(scope, execution_role_ids)
            .iter()
            .any(|candidate| candidate == role_id)
}

pub(crate) fn normalize_macro_trigger(trigger: MacroTrigger) -> CoreResult<MacroTrigger> {
    match trigger {
        MacroTrigger::Keyboard {
            code,
            ctrl,
            alt,
            shift,
            meta,
        } => Ok(MacroTrigger::Keyboard {
            code: normalize_macro_code(&code, "Macro shortcut key is invalid.")?,
            ctrl,
            alt,
            shift,
            meta,
        }),
        MacroTrigger::MouseButton {
            button,
            ctrl,
            alt,
            shift,
            meta,
        } if matches!(button.as_str(), "middle" | "back" | "forward") => {
            Ok(MacroTrigger::MouseButton {
                button,
                ctrl,
                alt,
                shift,
                meta,
            })
        }
        MacroTrigger::MouseButton { .. } => Err(domain(
            "MACRO_SHORTCUT_INVALID",
            "Macro shortcut mouse button is invalid.",
        )),
    }
}

fn normalize_macro_repeat(repeat: Option<MacroRepeat>) -> CoreResult<MacroRepeat> {
    match repeat.unwrap_or(MacroRepeat::Once) {
        MacroRepeat::Once => Ok(MacroRepeat::Once),
        MacroRepeat::Loop {
            interval_ms,
            max_iterations,
            max_duration_ms,
        } if interval_ms <= 86_400_000 => {
            if !macro_loop_limits_valid(max_iterations, max_duration_ms) {
                return Err(domain(
                    "MACRO_LOOP_LIMIT_INVALID",
                    "Macro loop limits must be 1 to 1000000 rounds or 1000 to 86400000 ms.",
                ));
            }
            Ok(MacroRepeat::Loop {
                interval_ms,
                max_iterations,
                max_duration_ms,
            })
        }
        MacroRepeat::Loop { .. } => Err(domain(
            "MACRO_TIME_INVALID",
            "Macro interval must be between 0 and 86400000 ms.",
        )),
    }
}

pub(crate) fn macro_loop_limits_valid(
    max_iterations: Option<u32>,
    max_duration_ms: Option<u32>,
) -> bool {
    max_iterations.is_none_or(|value| (1..=1_000_000).contains(&value))
        && max_duration_ms.is_none_or(|value| (1_000..=86_400_000).contains(&value))
}

/// Tags are free text the user groups records by: trimmed, bounded, and unique
/// without regard to case. An empty list is stored as absent.
pub(crate) fn normalize_tags(tags: Option<Vec<String>>) -> CoreResult<Option<Vec<String>>> {
    let mut seen = HashSet::new();
    let tags = tags
        .unwrap_or_default()
        .into_iter()
        .map(|tag| tag.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|tag| !tag.is_empty() && seen.insert(tag.to_lowercase()))
        .collect::<Vec<_>>();
    if tags.len() > 12 || tags.iter().any(|tag| tag.chars().count() > 24) {
        return Err(domain(
            "TAGS_INVALID",
            "Use at most 12 tags of up to 24 characters each.",
        ));
    }
    Ok((!tags.is_empty()).then_some(tags))
}

/// Settings that match the shared ones entirely are stored as absent.
pub(crate) fn normalize_role_page_settings(
    settings: Option<crate::model::RolePageSettingsRecord>,
) -> CoreResult<Option<crate::model::RolePageSettingsRecord>> {
    let settings = settings.unwrap_or_default();
    if let Some(effects) = &settings.effects {
        validate_game_effects(effects)?;
    }
    Ok((settings != crate::model::RolePageSettingsRecord::default()).then_some(settings))
}

fn normalize_macro_steps(steps: Vec<MacroStepInputRecord>) -> CoreResult<Vec<MacroStepDefinition>> {
    if steps.is_empty() {
        return Err(domain(
            "MACRO_STEPS_REQUIRED",
            "Macro must contain at least one step.",
        ));
    }
    if steps.len() > 100 {
        return Err(domain(
            "MACRO_STEPS_TOO_MANY",
            "Macro can contain at most 100 steps.",
        ));
    }
    let mut ids = HashSet::new();
    steps
        .into_iter()
        .map(|step| normalize_macro_step(step, &mut ids))
        .collect()
}

fn normalize_macro_step(
    step: MacroStepInputRecord,
    ids: &mut HashSet<String>,
) -> CoreResult<MacroStepDefinition> {
    let normalize_id = |id: Option<String>, ids: &mut HashSet<String>| {
        let candidate = id.map(|id| id.trim().to_owned()).unwrap_or_default();
        let id = if candidate.is_empty() || ids.contains(&candidate) {
            Uuid::new_v4().to_string()
        } else {
            candidate
        };
        ids.insert(id.clone());
        id
    };
    let normalize_disabled = |disabled: Option<bool>| disabled.filter(|disabled| *disabled);
    match step {
        MacroStepInputRecord::Key {
            id,
            disabled,
            code,
            modifiers,
            action,
            duration_ms,
            label,
        } => {
            let code = normalize_macro_code(&code, "Macro key step is invalid.")?;
            let modifiers = normalize_macro_modifiers(modifiers, &code)?;
            let action = action.unwrap_or_else(|| "tap".to_owned());
            if !matches!(
                action.as_str(),
                "tap" | "hold_for_duration" | "hold_until_stop"
            ) {
                return Err(domain(
                    "MACRO_KEY_ACTION_INVALID",
                    "Macro key action is invalid.",
                ));
            }
            match (action.as_str(), duration_ms) {
                ("hold_for_duration", Some(20..=86_400_000)) => {}
                ("hold_for_duration", _) => {
                    return Err(domain(
                        "MACRO_KEY_DURATION_INVALID",
                        "Macro key hold duration must be between 20 and 86400000 ms.",
                    ));
                }
                (_, None) => {}
                (_, Some(_)) => {
                    return Err(domain(
                        "MACRO_KEY_DURATION_UNEXPECTED",
                        "Macro key hold duration is only valid for timed holds.",
                    ));
                }
            }
            Ok(MacroStepDefinition::Key {
                id: normalize_id(id, ids),
                disabled: normalize_disabled(disabled),
                code,
                modifiers: (!modifiers.is_empty()).then_some(modifiers),
                action: Some(action),
                duration_ms,
                label: label.and_then(|label| {
                    let label = label.trim();
                    (!label.is_empty()).then(|| label.chars().take(48).collect())
                }),
            })
        }
        MacroStepInputRecord::Click {
            id,
            disabled,
            button,
            unit,
            anchor,
            x_percent,
            y_percent,
            x_px,
            y_px,
            x_reference_px,
            y_reference_px,
        } => Ok(MacroStepDefinition::Click {
            id: normalize_id(id, ids),
            disabled: normalize_disabled(disabled),
            button: normalize_macro_mouse_button(button)?,
            anchor: normalize_macro_click_anchor(anchor)?,
            position: normalize_macro_position(
                unit,
                [x_percent, y_percent],
                [x_px, y_px],
                [x_reference_px, y_reference_px],
            )?,
        }),
        MacroStepInputRecord::Scroll {
            id,
            disabled,
            unit,
            anchor,
            x_percent,
            y_percent,
            x_px,
            y_px,
            x_reference_px,
            y_reference_px,
            delta_x,
            delta_y,
        } => {
            if !macro_scroll_valid(delta_x, delta_y) {
                return Err(domain(
                    "MACRO_SCROLL_INVALID",
                    "Macro scroll distance must be between -10000 and 10000 px and not zero.",
                ));
            }
            Ok(MacroStepDefinition::Scroll {
                id: normalize_id(id, ids),
                disabled: normalize_disabled(disabled),
                anchor: normalize_macro_click_anchor(anchor)?,
                position: normalize_macro_position(
                    unit,
                    [x_percent, y_percent],
                    [x_px, y_px],
                    [x_reference_px, y_reference_px],
                )?,
                delta_x,
                delta_y,
            })
        }
        MacroStepInputRecord::Drag {
            id,
            disabled,
            button,
            unit,
            anchor,
            x_percent,
            y_percent,
            x_px,
            y_px,
            x_reference_px,
            y_reference_px,
            to_x,
            to_y,
            duration_ms,
        } => {
            if !macro_drag_duration_valid(duration_ms) {
                return Err(domain(
                    "MACRO_DRAG_DURATION_INVALID",
                    "Macro drag duration must be between 50 and 60000 ms.",
                ));
            }
            let position = normalize_macro_position(
                unit,
                [x_percent, y_percent],
                [x_px, y_px],
                [x_reference_px, y_reference_px],
            )?;
            let normalize_end = if position.unit_and_point().0 == "percent" {
                normalize_macro_percent
            } else {
                normalize_macro_pixel
            };
            Ok(MacroStepDefinition::Drag {
                id: normalize_id(id, ids),
                disabled: normalize_disabled(disabled),
                button: normalize_macro_mouse_button(button)?,
                anchor: normalize_macro_click_anchor(anchor)?,
                position,
                to_x: normalize_end(Some(to_x))?,
                to_y: normalize_end(Some(to_y))?,
                duration_ms,
            })
        }
        MacroStepInputRecord::Delay { id, disabled, ms } => {
            if ms > 86_400_000 {
                return Err(domain(
                    "MACRO_TIME_INVALID",
                    "Macro delay must be between 0 and 86400000 ms.",
                ));
            }
            Ok(MacroStepDefinition::Delay {
                id: normalize_id(id, ids),
                disabled: normalize_disabled(disabled),
                ms,
            })
        }
        MacroStepInputRecord::Macro {
            id,
            disabled,
            macro_id,
            call_mode,
        } => {
            let macro_id = macro_id.trim().to_owned();
            if macro_id.is_empty() || macro_id.len() > 128 {
                return Err(domain(
                    "MACRO_STEP_TARGET_INVALID",
                    "Macro step target is invalid.",
                ));
            }
            let call_mode = call_mode.unwrap_or_else(|| "wait".to_owned());
            if !matches!(call_mode.as_str(), "wait" | "trigger") {
                return Err(domain(
                    "MACRO_CALL_MODE_INVALID",
                    "Macro call mode is invalid.",
                ));
            }
            Ok(MacroStepDefinition::Macro {
                id: normalize_id(id, ids),
                disabled: normalize_disabled(disabled),
                macro_id,
                call_mode: Some(call_mode),
            })
        }
    }
}

pub(crate) fn macro_scroll_valid(delta_x: i32, delta_y: i32) -> bool {
    (delta_x != 0 || delta_y != 0)
        && [delta_x, delta_y]
            .iter()
            .all(|delta| (-10_000..=10_000).contains(delta))
}

pub(crate) fn macro_drag_duration_valid(duration_ms: u32) -> bool {
    (50..=10_000).contains(&duration_ms)
}

fn normalize_macro_position(
    unit: Option<String>,
    percent: [Option<f64>; 2],
    pixels: [Option<f64>; 2],
    reference_pixels: [Option<f64>; 2],
) -> CoreResult<crate::model::MacroClickDefinition> {
    match unit.as_deref().unwrap_or("percent") {
        "percent" => Ok(crate::model::MacroClickDefinition::Percent {
            unit: None,
            x_percent: normalize_macro_percent(percent[0])?,
            y_percent: normalize_macro_percent(percent[1])?,
        }),
        "px" => Ok(crate::model::MacroClickDefinition::Pixels {
            unit: "px".to_owned(),
            x_px: normalize_macro_pixel(pixels[0])?,
            y_px: normalize_macro_pixel(pixels[1])?,
        }),
        "reference-px" => Ok(crate::model::MacroClickDefinition::ReferencePixels {
            unit: "reference-px".to_owned(),
            x_reference_px: normalize_macro_pixel(reference_pixels[0])?,
            y_reference_px: normalize_macro_pixel(reference_pixels[1])?,
        }),
        _ => Err(domain("MACRO_STEP_INVALID", "Macro click unit is invalid.")),
    }
}

pub(crate) fn normalize_macro_code(code: &str, message: &str) -> CoreResult<String> {
    let code = code.trim();
    if code.is_empty() || code.len() > 48 || !code.bytes().all(|byte| byte.is_ascii_alphanumeric())
    {
        Err(domain("MACRO_KEY_CODE_INVALID", message))
    } else {
        Ok(code.to_owned())
    }
}

pub(crate) fn normalize_macro_modifiers(
    modifiers: Vec<String>,
    code: &str,
) -> CoreResult<Vec<String>> {
    const ORDER: [&str; 5] = ["primary", "ctrl", "alt", "shift", "meta"];
    if modifiers
        .iter()
        .any(|modifier| !ORDER.contains(&modifier.as_str()))
    {
        return Err(domain(
            "MACRO_KEY_MODIFIERS_INVALID",
            "Macro key modifiers are invalid.",
        ));
    }
    let modifiers = ORDER
        .iter()
        .filter(|modifier| modifiers.iter().any(|value| value == **modifier))
        .map(|modifier| (*modifier).to_owned())
        .collect::<Vec<_>>();
    if modifiers.iter().any(|modifier| modifier == "primary")
        && modifiers
            .iter()
            .any(|modifier| matches!(modifier.as_str(), "ctrl" | "meta"))
    {
        return Err(domain(
            "MACRO_KEY_PRIMARY_CONFLICT",
            "Primary cannot be combined with Ctrl or Meta.",
        ));
    }
    if !modifiers.is_empty()
        && matches!(
            code,
            "AltLeft"
                | "AltRight"
                | "ControlLeft"
                | "ControlRight"
                | "MetaLeft"
                | "MetaRight"
                | "ShiftLeft"
                | "ShiftRight"
        )
    {
        return Err(domain(
            "MACRO_KEY_COMBINATION_INVALID",
            "A key combination requires a non-modifier main key.",
        ));
    }
    Ok(modifiers)
}

fn normalize_macro_click_anchor(anchor: Option<String>) -> CoreResult<Option<String>> {
    let Some(anchor) = anchor else {
        return Ok(None);
    };
    if anchor == "top-left" {
        return Ok(None);
    }
    if matches!(
        anchor.as_str(),
        "top-center"
            | "top-right"
            | "center-left"
            | "center"
            | "center-right"
            | "bottom-left"
            | "bottom-center"
            | "bottom-right"
    ) {
        Ok(Some(anchor))
    } else {
        Err(domain(
            "MACRO_STEP_INVALID",
            "Macro click anchor is invalid.",
        ))
    }
}

fn normalize_macro_mouse_button(button: Option<String>) -> CoreResult<Option<String>> {
    match button.as_deref().unwrap_or("left") {
        "left" => Ok(None),
        "middle" | "right" => Ok(button),
        _ => Err(domain(
            "MACRO_STEP_INVALID",
            "Macro click mouse button is invalid.",
        )),
    }
}

pub(crate) fn normalize_macro_percent(value: Option<f64>) -> CoreResult<f64> {
    let value = value.ok_or_else(|| {
        domain(
            "MACRO_CLICK_PERCENT_INVALID",
            "Macro click offset must be between -100 and 100.",
        )
    })?;
    if !value.is_finite() || !(-100.0..=100.0).contains(&value) {
        Err(domain(
            "MACRO_CLICK_PERCENT_INVALID",
            "Macro click offset must be between -100 and 100.",
        ))
    } else {
        Ok((value * 100.0).round() / 100.0)
    }
}

pub(crate) fn normalize_macro_pixel(value: Option<f64>) -> CoreResult<f64> {
    let value = value.ok_or_else(|| {
        domain(
            "MACRO_STEP_INVALID",
            "Macro click offset must be a safe pixel integer.",
        )
    })?;
    let rounded = value.round();
    if !value.is_finite() || rounded.abs() > 9_007_199_254_740_991.0 {
        Err(domain(
            "MACRO_STEP_INVALID",
            "Macro click offset must be a safe pixel integer.",
        ))
    } else {
        Ok(rounded)
    }
}

fn ensure_unique_workspace_name(
    workspaces: &[StateLaunchWorkspaceRecord],
    name: &str,
    current_id: Option<&str>,
) -> CoreResult<()> {
    if workspaces.iter().any(|workspace| {
        Some(workspace.id.as_str()) != current_id
            && workspace.name.to_lowercase() == name.to_lowercase()
    }) {
        return Err(domain(
            "WORKSPACE_NAME_DUPLICATE",
            "A launch workspace with this name already exists.",
        ));
    }
    Ok(())
}

pub(crate) fn validate_macro_candidate(
    macros: &[StateMacroRecord],
    candidate: &StateMacroRecord,
    current_id: Option<&str>,
) -> CoreResult<()> {
    validate_collection_record(
        StateCollection::Macros,
        &serde_json::to_value(candidate).map_err(|error| CoreError::Internal(error.to_string()))?,
    )?;
    if candidate.activation_mode == Some(MacroActivationMode::Hold) && candidate.trigger.is_none() {
        return Err(domain(
            "MACRO_HOLD_TRIGGER_REQUIRED",
            "A hold macro requires a shortcut.",
        ));
    }
    if candidate
        .trigger
        .as_ref()
        .is_some_and(is_reserved_macro_trigger)
    {
        return Err(domain(
            "MACRO_TRIGGER_RESERVED",
            "Macro shortcut is reserved by Rion Studio.",
        ));
    }
    if let Some(trigger) = &candidate.trigger
        && macros.iter().any(|item| {
            let candidate_source_role_ids = macro_shortcut_source_role_ids(
                &candidate.shortcut_source_scope,
                &candidate.role_ids,
            );
            let item_source_role_ids =
                macro_shortcut_source_role_ids(&item.shortcut_source_scope, &item.role_ids);
            Some(item.id.as_str()) != current_id
                && item.trigger.as_ref().is_some_and(|other| {
                    serde_json::to_value(other).ok() == serde_json::to_value(trigger).ok()
                })
                && (matches!(
                    candidate.shortcut_source_scope,
                    MacroShortcutSourceScope::AllRoles
                ) || matches!(
                    item.shortcut_source_scope,
                    MacroShortcutSourceScope::AllRoles
                ) || item_source_role_ids
                    .iter()
                    .any(|id| candidate_source_role_ids.contains(id)))
        })
    {
        return Err(domain(
            "MACRO_TRIGGER_CONFLICT",
            "Macro shortcut conflicts with another macro for an overlapping source role.",
        ));
    }
    Ok(())
}
