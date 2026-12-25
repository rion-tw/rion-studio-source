use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    io::{BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use serde_json::{Map, Value, json};
use url::Url;
use uuid::Uuid;

use crate::{
    domain::{
        BUILTIN_GAMES, BuiltinGameDefinition, MAX_IMAGE_DATA_URL_LENGTH, is_reserved_macro_trigger,
        macro_shortcut_source_role_ids, normalize_color, normalize_game_browser_settings,
        normalize_game_window as normalize_state_game_window, normalize_image,
        normalize_macro_code, normalize_macro_modifiers, normalize_macro_percent,
        normalize_macro_pixel, normalize_macro_settings, normalize_macro_trigger,
        normalize_workspace_slots, normalize_workspace_template, validate_game_browser_settings,
        validate_macro_settings,
    },
    error::{CoreError, CoreResult},
    macro_graph::{validate_macro_graph, validate_macro_steps_graph},
    model::{
        CoreStateSnapshotRecord, GameBrowserSettingsRecord, GameWindowTabRecord,
        MacroActivationMode, MacroSettingsRecord, MacroShortcutSourceScope, MacroStepDefinition, MacroTrigger,
        PortableDataRecord, PortableDataSelectionRecord, PortableExportResultRecord,
        PortableGameRecord, PortableGameWindowRecord, PortableImportOperationsRecord,
        PortableImportPreviewRecord, PortableImportResultRecord, PortableImportWarningRecord,
        PortableLaunchWorkspaceRecord, PortableMacroConflictCandidateRecord,
        PortableMacroConflictRecord, PortableMacroConflictResolutionRecord, PortableMacroRecord,
        PortablePreferencesRecord, PortableRoleRecord, StateCollection, StateGameRecord,
        StateGameWindowRecord, StateLaunchWorkspaceRecord, StateMacroRecord,
        StateRoleRecord, StateWorkspaceSlotRecord, WorkspaceSlotInputRecord,
    },
};

const PORTABLE_APP: &str = "Rion Studio";
pub const PORTABLE_SCHEMA_VERSION: u64 = 24;
const MAX_SLOTS: usize = 9;
const MAX_STEPS: usize = 100;
const MAX_PENDING_IMPORTS: usize = 8;
const PENDING_IMPORT_TTL: Duration = Duration::from_secs(15 * 60);
const MAX_PORTABLE_BYTES: u64 = 128 * 1024 * 1024;

#[cfg(test)]
pub fn normalize(raw: &str) -> CoreResult<Value> {
    if raw.len() as u64 > MAX_PORTABLE_BYTES {
        return Err(invalid("portable data is too large"));
    }
    let source: Value = serde_json::from_str(raw)
        .map_err(|error| invalid(format!("portable JSON is invalid: {error}")))?;
    normalize_value(source)
}

fn normalize_value(source: Value) -> CoreResult<Value> {
    let object = source
        .as_object()
        .ok_or_else(|| invalid("portable data must be an object"))?;
    if object.get("app").and_then(Value::as_str) != Some(PORTABLE_APP) {
        return Err(invalid("portable app metadata is invalid"));
    }
    let schema = object
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .ok_or_else(|| {
            CoreError::UnsupportedDataVersion(format!(
                "portable schema must be exactly {PORTABLE_SCHEMA_VERSION}"
            ))
        })?;
    if !(11..=PORTABLE_SCHEMA_VERSION).contains(&schema) {
        return Err(CoreError::UnsupportedDataVersion(format!(
            "portable schema {schema} is unsupported; expected 11 through {PORTABLE_SCHEMA_VERSION}"
        )));
    }
    let mut roles = normalize_array(object, "roles", normalize_role)?;
    let input_games = object
        .get("games")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("portable games must be an array"))?
        .iter()
        .map(|value| normalize_game(value, schema))
        .collect::<CoreResult<Vec<_>>>()?;
    let workspaces = normalize_workspaces(object, schema)?;
    let (games, recovered_roles) = recover_games(input_games, roles)?;
    roles = recovered_roles;
    let macros = normalize_macros(object, true, schema)?;
    let game_windows = object
        .get("gameWindows")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("portable gameWindows must be an array"))?
        .iter()
        .map(|value| normalize_game_window(value, schema, &workspaces))
        .collect::<CoreResult<Vec<_>>>()?;
    ensure_unique_ids(&games, "id", "game")?;
    ensure_unique_ids(&roles, "id", "role")?;
    ensure_unique_ids(&workspaces, "id", "workspace")?;
    ensure_unique_ids(&game_windows, "id", "game window")?;
    ensure_unique_ids(&macros, "id", "macro")?;
    validate_macro_graph(&macros).map_err(|_| portable_macro_dependency_invalid())?;
    let mut output = Map::new();
    output.insert("app".to_owned(), json!(PORTABLE_APP));
    output.insert("schemaVersion".to_owned(), json!(PORTABLE_SCHEMA_VERSION));
    output.insert(
        "exportedAt".to_owned(),
        json!(
            object
                .get("exportedAt")
                .and_then(Value::as_str)
                .unwrap_or_default()
        ),
    );
    output.insert(
        "appVersion".to_owned(),
        json!(
            object
                .get("appVersion")
                .and_then(Value::as_str)
                .unwrap_or_default()
        ),
    );
    output.insert("games".to_owned(), Value::Array(games));
    output.insert("roles".to_owned(), Value::Array(roles));
    output.insert("launchWorkspaces".to_owned(), Value::Array(workspaces));
    output.insert("gameWindows".to_owned(), Value::Array(game_windows));
    output.insert("macros".to_owned(), Value::Array(macros));
    if let Some(preferences) = normalize_preferences(object.get("preferences"))? {
        output.insert("preferences".to_owned(), preferences);
    }
    Ok(Value::Object(output))
}

fn normalize_array(
    object: &Map<String, Value>,
    key: &str,
    normalize: fn(&Value) -> CoreResult<Value>,
) -> CoreResult<Vec<Value>> {
    object
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| invalid(format!("portable {key} must be an array")))?
        .iter()
        .map(normalize)
        .collect()
}

fn normalize_game(value: &Value, _portable_schema: u64) -> CoreResult<Value> {
    let source = object(value, "game")?;
    let id = required_string(source, "id", "game")?;
    let kind = required_string(source, "source", "game")?;
    if !matches!(kind.as_str(), "builtin" | "custom") {
        return Err(invalid("portable game source is invalid"));
    }
    let builtin_key = optional_string(source.get("builtinKey"));
    if kind == "builtin"
        && builtin_key
            .as_deref()
            .is_none_or(|key| !BUILTIN_GAMES.iter().any(|game| game.key == key))
    {
        return Err(invalid("portable built-in game is invalid"));
    }
    let mut game = Map::new();
    game.insert("id".to_owned(), json!(id));
    game.insert("source".to_owned(), json!(kind));
    // A built-in key identifies built-in games only. Carrying it on a custom
    // game would let apply recreate the fixed built-in id beside an existing one.
    if let Some(key) = builtin_key.as_ref().filter(|_| kind == "builtin") {
        game.insert("builtinKey".to_owned(), json!(key));
    }
    game.insert(
        "name".to_owned(),
        json!(required_string(source, "name", "game")?),
    );
    copy_optional_image(source, &mut game, "iconImageDataUrl")?;
    copy_optional_image(source, &mut game, "coverImageDataUrl")?;
    game.insert(
        "defaultLaunchUrl".to_owned(),
        json!(normalize_url(required_string(
            source,
            "defaultLaunchUrl",
            "game",
        )?)?),
    );
    if source.get("inferred").and_then(Value::as_bool) == Some(true) {
        game.insert("inferred".to_owned(), Value::Bool(true));
    }
    Ok(Value::Object(game))
}

fn normalize_role(value: &Value) -> CoreResult<Value> {
    let source = object(value, "role")?;
    let mut role = Map::new();
    role.insert(
        "id".to_owned(),
        json!(required_string(source, "id", "role")?),
    );
    if let Some(game_id) = optional_string(source.get("gameId")) {
        role.insert("gameId".to_owned(), json!(game_id));
    }
    role.insert(
        "name".to_owned(),
        json!(required_string(source, "name", "role")?),
    );
    role.insert(
        "launchUrl".to_owned(),
        json!(normalize_url(required_string(
            source,
            "launchUrl",
            "role",
        )?)?),
    );
    role.insert(
        "notes".to_owned(),
        json!(
            source
                .get("notes")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim()
        ),
    );
    if let Some(tags) = normalize_portable_tags(source)? {
        role.insert("tags".to_owned(), json!(tags));
    }
    if let Some(settings) = normalize_portable_page_settings(source)? {
        role.insert("pageSettings".to_owned(), json!(settings));
    }
    copy_optional_image(source, &mut role, "coverImageDataUrl")?;
    if let Some(color) = normalize_color(optional_string(source.get("coverImageDominantColor")))? {
        role.insert("coverImageDominantColor".to_owned(), json!(color));
    }
    Ok(Value::Object(role))
}

fn normalize_game_window(value: &Value, schema: u64, workspaces: &[Value]) -> CoreResult<Value> {
    let mut value = value.clone();
    if let Some(tabs) = value.get_mut("tabs").and_then(Value::as_array_mut) {
        for tab in tabs {
            if let Some(slots) = tab.get_mut("workspaceSlots").and_then(Value::as_array_mut) {
                for slot in slots {
                    normalize_portable_web_slot(slot, schema)?;
                }
            }
        }
    }
    let mut window = serde_json::from_value::<PortableGameWindowRecord>(value)
        .map_err(|error| invalid(format!("portable game window is invalid: {error}")))?;
    window.id = window.id.trim().to_owned();
    window.name = window.name.trim().to_owned();
    if window.id.is_empty() || window.id.len() > 128 {
        return Err(invalid("portable game window id is invalid"));
    }
    if window.name.is_empty() || window.name.chars().count() > 80 {
        return Err(invalid("portable game window name is invalid"));
    }
    for tab in &mut window.tabs {
        if tab.tab_type != "workspace" || !tab.workspace_slots.is_empty() {
            continue;
        }
        if schema >= 19 {
            return Err(invalid(
                "portable workspace game-window tab requires workspaceSlots",
            ));
        }
        let workspace = workspaces
            .iter()
            .find(|workspace| workspace.get("id").and_then(Value::as_str) == Some(&tab.source_id))
            .cloned()
            .map(serde_json::from_value::<PortableLaunchWorkspaceRecord>)
            .transpose()
            .map_err(|error| invalid(format!("portable workspace is invalid: {error}")))?;
        let Some(workspace) = workspace else {
            continue;
        };
        tab.workspace_slots = workspace.slots;
        for slot in &mut tab.workspace_slots {
            let Some(role_id) = slot.role_id.as_deref() else {
                continue;
            };
            // An exact slot match wins over a role match; one combined search
            // lets an earlier role match claim another slot's saved rect.
            if let Some(saved) = tab
                .role_slots
                .iter()
                .find(|saved| saved.slot_id == slot.id)
                .or_else(|| tab.role_slots.iter().find(|saved| saved.role_id == role_id))
            {
                slot.rect = saved.rect.clone();
                slot.browser_zoom_percent = saved.browser_zoom_percent;
            }
        }
        tab.role_slots = tab
            .workspace_slots
            .iter()
            .filter_map(|slot| {
                Some(crate::model::GameWindowRoleSlotRecord {
                    slot_id: slot.id.clone(),
                    role_id: slot.role_id.clone()?,
                    rect: slot.rect.clone(),
                    browser_zoom_percent: slot.browser_zoom_percent,
                })
            })
            .collect();
    }
    let now = chrono::Utc::now().to_rfc3339();
    crate::domain::validate_game_window_collection(&[StateGameWindowRecord {
        id: window.id.clone(),
        name: window.name.clone(),
        target_display: window.target_display.clone(),
        placement: window.placement.clone(),
        tabs: window.tabs.clone(),
        active_tab_id: window.active_tab_id.clone(),
        created_at: now.clone(),
        updated_at: now,
    }])?;
    serde_json::to_value(window)
        .map_err(|error| invalid(format!("portable game window is invalid: {error}")))
}

fn recover_games(mut games: Vec<Value>, roles: Vec<Value>) -> CoreResult<(Vec<Value>, Vec<Value>)> {
    let mut game_ids = games
        .iter()
        .filter_map(|game| game.get("id").and_then(Value::as_str).map(str::to_owned))
        .collect::<HashSet<_>>();
    let mut game_by_url = games
        .iter()
        .filter_map(|game| {
            Some((
                game.get("defaultLaunchUrl")?.as_str()?.to_owned(),
                game.get("id")?.as_str()?.to_owned(),
            ))
        })
        .collect::<HashMap<_, _>>();
    let mut used_names = games
        .iter()
        .filter_map(|game| game.get("name")?.as_str().map(normalize_name_key))
        .collect::<HashSet<_>>();
    let mut recovered_roles = Vec::with_capacity(roles.len());
    for mut role in roles {
        let object = role
            .as_object_mut()
            .ok_or_else(|| invalid("portable role must be an object"))?;
        let current = object.get("gameId").and_then(Value::as_str);
        if current.is_some_and(|id| game_ids.contains(id)) {
            recovered_roles.push(role);
            continue;
        }
        let launch_url = object
            .get("launchUrl")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let game_id = if let Some(id) = game_by_url.get(&launch_url) {
            id.clone()
        } else if let Some(builtin) = BUILTIN_GAMES
            .iter()
            .find(|game| game.default_launch_url == launch_url)
        {
            if !game_ids.contains(builtin.id) {
                games.push(json!({
                    "id": builtin.id,
                    "inferred": true,
                    "source": "builtin",
                    "builtinKey": builtin.key,
                    "name": builtin.name,
                    "defaultLaunchUrl": builtin.default_launch_url
                }));
                game_ids.insert(builtin.id.to_owned());
                game_by_url.insert(launch_url.clone(), builtin.id.to_owned());
            }
            builtin.id.to_owned()
        } else {
            let id = format!("recovered-game-{}", Uuid::new_v4());
            let host = Url::parse(&launch_url)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned))
                .unwrap_or_else(|| "Imported Game".to_owned());
            let name = unique_name(&host, &mut used_names);
            games.push(json!({
                "id": id,
                "inferred": true,
                "source": "custom",
                "name": name,
                "defaultLaunchUrl": launch_url
            }));
            game_ids.insert(id.clone());
            game_by_url.insert(launch_url.clone(), id.clone());
            id
        };
        object.insert("gameId".to_owned(), json!(game_id));
        object.insert("gameRecovered".to_owned(), Value::Bool(true));
        recovered_roles.push(role);
    }
    Ok((games, recovered_roles))
}

fn normalize_workspaces(object: &Map<String, Value>, schema: u64) -> CoreResult<Vec<Value>> {
    let values = object
        .get("launchWorkspaces")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("portable launchWorkspaces must be an array"))?;
    values
        .iter()
        .map(|value| normalize_workspace(value, schema))
        .collect()
}

fn normalize_workspace(value: &Value, schema: u64) -> CoreResult<Value> {
    let source = object(value, "workspace")?;
    let template = required_string(source, "template", "workspace")?;
    normalize_workspace_template(Some(&template))
        .map_err(|_| invalid("portable workspace template is invalid"))?;
    let slots = source
        .get("slots")
        .and_then(Value::as_array)
        .filter(|slots| slots.len() <= MAX_SLOTS)
        .ok_or_else(|| invalid("portable workspace slots are invalid"))?;
    let mut role_ids = HashSet::new();
    let slots = slots
        .iter()
        .enumerate()
        .map(|(index, slot)| normalize_slot(slot, index, &mut role_ids, schema))
        .collect::<CoreResult<Vec<_>>>()?;
    Ok(json!({
        "id": required_string(source, "id", "workspace")?,
        "name": required_string(source, "name", "workspace")?,
        "template": template,
        "slots": slots
    }))
}

fn normalize_slot(
    value: &Value,
    index: usize,
    role_ids: &mut HashSet<String>,
    schema: u64,
) -> CoreResult<Value> {
    let source = object(value, "workspace slot")?;
    let role_id = optional_string(source.get("roleId"));
    let web = source
        .get("web")
        .map(|value| normalize_portable_web(value, schema))
        .transpose()?;
    if role_id.is_some() && web.is_some() {
        return Err(invalid(
            "portable workspace slot cannot contain both a role and a web app",
        ));
    }
    if let Some(role_id) = &role_id
        && !role_ids.insert(role_id.clone())
    {
        return Err(invalid(
            "portable workspace role assignments are duplicated",
        ));
    }
    let rect = source
        .get("rect")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid("portable workspace slot rectangle is invalid"))?;
    let number = |key: &str| {
        rect.get(key)
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite())
            .ok_or_else(|| invalid("portable workspace slot rectangle is invalid"))
    };
    let (x, y, width, height) = (
        number("x")?,
        number("y")?,
        number("width")?,
        number("height")?,
    );
    if x < 0.0
        || y < 0.0
        || width <= 0.0
        || height <= 0.0
        || x + width > 1.000_001
        || y + height > 1.000_001
    {
        return Err(invalid("portable workspace slot rectangle is out of range"));
    }
    let mut slot = Map::new();
    slot.insert(
        "id".to_owned(),
        json!(optional_string(source.get("id")).unwrap_or_else(|| format!("slot-{}", index + 1))),
    );
    if let Some(role_id) = role_id {
        slot.insert("roleId".to_owned(), json!(role_id));
    } else if let Some(web) = web {
        slot.insert("web".to_owned(), web);
    }
    if (slot.contains_key("roleId") || slot.contains_key("web"))
        && let Some(zoom) = source.get("browserZoomPercent").and_then(Value::as_f64)
    {
        if !(25.0..=500.0).contains(&zoom) {
            return Err(invalid("portable slot zoom is invalid"));
        }
        slot.insert("browserZoomPercent".to_owned(), json!(zoom));
    }
    slot.insert(
        "rect".to_owned(),
        json!({ "x": x, "y": y, "width": width, "height": height }),
    );
    Ok(Value::Object(slot))
}

fn normalize_portable_web_slot(slot: &mut Value, schema: u64) -> CoreResult<()> {
    let Some(slot) = slot.as_object_mut() else {
        return Ok(());
    };
    let Some(web) = slot.get("web") else {
        return Ok(());
    };
    slot.insert("web".to_owned(), normalize_portable_web(web, schema)?);
    Ok(())
}

fn normalize_portable_web(value: &Value, schema: u64) -> CoreResult<Value> {
    let web = object(value, "workspace web slot")?;
    if schema <= 21 {
        return Ok(json!({}));
    }
    let Some(last_url) = web.get("lastUrl") else {
        return Ok(json!({}));
    };
    let last_url = last_url
        .as_str()
        .ok_or_else(|| invalid("portable workspace web slot last URL must be a string"))?
        .trim();
    if last_url.is_empty() || last_url.len() > 2_048 {
        return Err(invalid("portable workspace web slot last URL is invalid"));
    }
    let last_url = Url::parse(last_url)
        .ok()
        .filter(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.host_str().is_some()
                && url.username().is_empty()
                && url.password().is_none()
        })
        .ok_or_else(|| invalid("portable workspace web slot last URL is invalid"))?
        .to_string();
    Ok(json!({ "lastUrl": last_url }))
}

fn normalize_macros(
    object: &Map<String, Value>,
    supports_modifiers: bool,
    schema: u64,
) -> CoreResult<Vec<Value>> {
    let values = object
        .get("macros")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("portable macros must be an array"))?;
    values
        .iter()
        .map(|value| normalize_macro(value, supports_modifiers, schema))
        .collect()
}

fn normalize_macro(value: &Value, supports_modifiers: bool, schema: u64) -> CoreResult<Value> {
    let source = object(value, "macro")?;
    let role_ids = source
        .get("roleIds")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("portable macro roleIds are invalid"))?
        .iter()
        .map(|id| {
            id.as_str()
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| invalid("portable macro roleId is invalid"))
        })
        .collect::<CoreResult<Vec<_>>>()?;
    if role_ids.iter().collect::<HashSet<_>>().len() != role_ids.len() {
        return Err(invalid("portable macro roleIds are duplicated"));
    }
    let steps = source
        .get("steps")
        .and_then(Value::as_array)
        .filter(|steps| !steps.is_empty() && steps.len() <= MAX_STEPS)
        .ok_or_else(|| invalid("portable macro steps are invalid"))?;
    let mut step_ids = HashSet::new();
    let steps = steps
        .iter()
        .map(|step| normalize_step(step, supports_modifiers, schema, &mut step_ids))
        .collect::<CoreResult<Vec<_>>>()?;
    let repeat = source
        .get("repeat")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid("portable macro repeat is invalid"))?;
    let repeat = match repeat.get("type").and_then(Value::as_str) {
        Some("once") => json!({ "type": "once" }),
        Some("loop") => {
            let mut normalized = json!({
                "type": "loop",
                "intervalMs": repeat.get("intervalMs").and_then(Value::as_u64).filter(|value| *value <= 86_400_000).ok_or_else(|| invalid("portable macro loop interval is invalid"))?
            });
            let limit = |key: &str| {
                repeat
                    .get(key)
                    .map(|value| {
                        value
                            .as_u64()
                            .and_then(|value| u32::try_from(value).ok())
                            .ok_or_else(|| invalid("portable macro loop limit is invalid"))
                    })
                    .transpose()
            };
            let limits = [
                ("maxIterations", limit("maxIterations")?),
                ("maxDurationMs", limit("maxDurationMs")?),
            ];
            if !crate::domain::macro_loop_limits_valid(limits[0].1, limits[1].1) {
                return Err(invalid("portable macro loop limit is invalid"));
            }
            for (key, value) in limits {
                if let Some(value) = value {
                    normalized[key] = json!(value);
                }
            }
            normalized
        }
        _ => return Err(invalid("portable macro repeat is invalid")),
    };
    let activation_mode = match (schema, source.get("activationMode").and_then(Value::as_str)) {
        (11..=22, None | Some("toggle")) => "press",
        (11..=22, Some("while_held")) => "hold",
        (23..=PORTABLE_SCHEMA_VERSION, Some("press")) => "press",
        (23..=PORTABLE_SCHEMA_VERSION, Some("hold")) => "hold",
        _ => return Err(invalid("portable macro activation mode is invalid")),
    };
    let trigger = source.get("trigger").map(normalize_trigger).transpose()?;
    if activation_mode == "hold" && trigger.is_none() {
        return Err(invalid("hold portable macro requires a trigger"));
    }
    let mut macro_value = Map::new();
    macro_value.insert(
        "id".to_owned(),
        json!(required_string(source, "id", "macro")?),
    );
    macro_value.insert(
        "enabled".to_owned(),
        json!(
            source
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true)
        ),
    );
    macro_value.insert("activationMode".to_owned(), json!(activation_mode));
    macro_value.insert(
        "name".to_owned(),
        json!(required_string(source, "name", "macro")?),
    );
    macro_value.insert("roleIds".to_owned(), json!(role_ids));
    if let Some(tags) = normalize_portable_tags(source)? {
        macro_value.insert("tags".to_owned(), json!(tags));
    }
    let execution_mode = source
        .get("executionMode")
        .map(|value| {
            value
                .as_str()
                .ok_or_else(|| invalid("portable macro executionMode is invalid"))
        })
        .transpose()?
        .unwrap_or("selected_roles");
    if !matches!(execution_mode, "source_role" | "selected_roles") {
        return Err(invalid("portable macro executionMode is invalid"));
    }
    if source.contains_key("executionMode") {
        macro_value.insert("executionMode".to_owned(), json!(execution_mode));
    }
    if execution_mode == "source_role" {
        macro_value.insert("roleIds".to_owned(), json!([]));
    }
    let shortcut_source_scope =
        normalize_portable_macro_shortcut_source_scope(source, schema, trigger.is_some())?;
    macro_value.insert("shortcutSourceScope".to_owned(), shortcut_source_scope);
    if let Some(trigger) = trigger {
        macro_value.insert("trigger".to_owned(), trigger);
    }
    macro_value.insert("repeat".to_owned(), repeat);
    macro_value.insert("steps".to_owned(), Value::Array(steps));
    Ok(Value::Object(macro_value))
}

fn normalize_portable_page_settings(
    source: &Map<String, Value>,
) -> CoreResult<Option<crate::model::RolePageSettingsRecord>> {
    let settings = source
        .get("pageSettings")
        .filter(|value| !value.is_null())
        .map(|value| serde_json::from_value(value.clone()))
        .transpose()
        .map_err(|_| invalid("portable role page settings are invalid"))?;
    crate::domain::normalize_role_page_settings(settings)
        .map_err(|_| invalid("portable role page settings are invalid"))
}

fn normalize_portable_tags(source: &Map<String, Value>) -> CoreResult<Option<Vec<String>>> {
    source
        .get("tags")
        .map(|value| {
            serde_json::from_value::<Vec<String>>(value.clone())
                .map_err(|_| invalid("portable tags are invalid"))
        })
        .transpose()
        .and_then(|tags| {
            crate::domain::normalize_tags(tags).map_err(|_| invalid("portable tags are invalid"))
        })
}

fn normalize_portable_macro_shortcut_source_scope(
    source: &Map<String, Value>,
    schema: u64,
    has_trigger: bool,
) -> CoreResult<Value> {
    if (!has_trigger && source.get("executionMode").and_then(Value::as_str) != Some("source_role"))
        || schema < 15
    {
        return Ok(json!({ "type": "all_execution_roles" }));
    }
    let scope = source
        .get("shortcutSourceScope")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid("portable macro shortcutSourceScope is invalid"))?;
    match scope.get("type").and_then(Value::as_str) {
        Some("all_roles")
            if source.get("executionMode").and_then(Value::as_str) == Some("source_role") =>
        {
            Ok(json!({ "type": "all_roles" }))
        }
        Some("all_execution_roles") => Ok(json!({ "type": "all_execution_roles" })),
        Some("selected_roles") => {
            let role_ids = scope
                .get("roleIds")
                .and_then(Value::as_array)
                .ok_or_else(|| invalid("portable macro shortcut source roleIds are invalid"))?
                .iter()
                .map(|id| {
                    id.as_str()
                        .map(str::trim)
                        .filter(|id| !id.is_empty())
                        .map(str::to_owned)
                        .ok_or_else(|| invalid("portable macro shortcut source roleId is invalid"))
                })
                .collect::<CoreResult<Vec<_>>>()?;
            if (role_ids.is_empty()
                && (has_trigger
                    || source.get("executionMode").and_then(Value::as_str) != Some("source_role")))
                || role_ids.iter().collect::<HashSet<_>>().len() != role_ids.len()
            {
                return Err(invalid(
                    "portable macro shortcut source roleIds are invalid",
                ));
            }
            Ok(json!({ "type": "selected_roles", "roleIds": role_ids }))
        }
        _ => Err(invalid("portable macro shortcutSourceScope is invalid")),
    }
}
