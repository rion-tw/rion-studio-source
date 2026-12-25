pub(crate) fn is_reserved_macro_trigger(trigger: &MacroTrigger) -> bool {
    let MacroTrigger::Keyboard {
        code,
        ctrl,
        alt,
        shift,
        meta,
    } = trigger
    else {
        return false;
    };
    let overlay = code == "KeyM" && *ctrl && *shift && !*alt && !*meta;
    let tab_switch = code == "Tab" && *ctrl && !*alt && !*meta;
    let primary_only = !*alt && ctrl != meta;
    let quick_access = primary_only && !*shift && code == "KeyK";
    let zoom = primary_only
        && (matches!(code.as_str(), "Equal" | "Plus" | "NumpadAdd")
            || (!*shift
                && matches!(
                    code.as_str(),
                    "Minus" | "NumpadSubtract" | "Digit0" | "Numpad0"
                )));
    overlay || tab_switch || zoom || quick_access
}

fn validate_macro_records_graph(macros: &[StateMacroRecord]) -> CoreResult<()> {
    crate::macro_graph::validate_macro_steps_graph(
        macros
            .iter()
            .map(|item| (item.id.as_str(), item.steps.as_slice())),
    )
}

fn macro_referrer_names(
    macros: &[StateMacroRecord],
    id: &str,
    excluded: &HashSet<String>,
) -> Vec<String> {
    macros.iter().filter(|item| !excluded.contains(&item.id) && item.steps.iter().any(|step| matches!(step, MacroStepDefinition::Macro { macro_id, .. } if macro_id == id))).map(|item| item.name.clone()).collect()
}

fn domain(code: &'static str, message: &str) -> CoreError {
    CoreError::Domain {
        code,
        message: message.to_owned(),
    }
}

fn normalize_name(
    value: &str,
    required_code: &'static str,
    long_code: &'static str,
) -> CoreResult<String> {
    let value = value.trim();
    if value.is_empty() {
        return Err(domain(required_code, "Name is required."));
    }
    if value.chars().count() > 80 {
        return Err(domain(long_code, "Name must be 80 characters or fewer."));
    }
    Ok(value.to_owned())
}

fn normalize_http_url(value: &str, code: &'static str) -> CoreResult<String> {
    let value = value.trim();
    if value.is_empty() || value.len() > 2_048 {
        return Err(domain(code, "URL must use HTTP or HTTPS."));
    }
    let url = Url::parse(value).map_err(|_| domain(code, "URL must use HTTP or HTTPS."))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(domain(code, "URL must use HTTP or HTTPS."));
    }
    Ok(url.to_string())
}

pub(crate) fn normalize_image(
    value: Option<String>,
    max_len: usize,
    code: &'static str,
) -> CoreResult<Option<String>> {
    let Some(value) = value else { return Ok(None) };
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    // Mirror the image MIME types the state database stores as blobs, so an
    // unsupported data URL fails here with the caller's domain code instead of
    // later as a generic persistence error.
    let supported = value.split_once(";base64,").is_some_and(|(header, body)| {
        matches!(
            header,
            "data:image/png"
                | "data:image/jpeg"
                | "data:image/jpg"
                | "data:image/webp"
                | "data:image/gif"
        ) && base64::Engine::decode(&base64::engine::general_purpose::STANDARD, body).is_ok()
    });
    if value.len() > max_len || !supported {
        return Err(domain(code, "Image must be a valid supported data URL."));
    }
    Ok(Some(value.to_owned()))
}

pub(crate) fn normalize_color(value: Option<String>) -> CoreResult<Option<String>> {
    let Some(value) = value else { return Ok(None) };
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if value.len() != 7
        || !value.starts_with('#')
        || !value[1..].chars().all(|ch| ch.is_ascii_hexdigit())
    {
        return Err(domain(
            "ROLE_COVER_COLOR_INVALID",
            "Role cover dominant color must be a valid hex color.",
        ));
    }
    Ok(Some(value.to_ascii_uppercase()))
}

fn normalize_game_id(value: &str) -> CoreResult<String> {
    let value = value.trim();
    if value.is_empty() || value.len() > 120 {
        return Err(domain("ROLE_GAME_INVALID", "Role game is invalid."));
    }
    Ok(value.to_owned())
}

fn ensure_unique_game_name(
    games: &[StateGameRecord],
    name: &str,
    current_id: Option<&str>,
) -> CoreResult<()> {
    if games
        .iter()
        .any(|game| {
            Some(game.id.as_str()) != current_id && game.name.to_lowercase() == name.to_lowercase()
        })
    {
        return Err(domain(
            "GAME_NAME_DUPLICATE",
            "A game with this name already exists.",
        ));
    }
    Ok(())
}

fn ensure_unique_role_name(
    roles: &[StateRoleRecord],
    game_id: &str,
    name: &str,
    current_id: Option<&str>,
) -> CoreResult<()> {
    if roles.iter().any(|role| {
        Some(role.id.as_str()) != current_id
            && role.game_id == game_id
            && role.name.to_lowercase() == name.to_lowercase()
    }) {
        return Err(domain(
            "ROLE_NAME_DUPLICATE",
            "A role with this name already exists.",
        ));
    }
    Ok(())
}

fn ensure_game_exists(games: &[StateGameRecord], game_id: &str) -> CoreResult<()> {
    if games.iter().any(|game| game.id == game_id) {
        Ok(())
    } else {
        Err(domain("ROLE_GAME_INVALID", "Role game is invalid."))
    }
}

pub(crate) struct BuiltinGameDefinition {
    pub id: &'static str,
    pub key: &'static str,
    pub name: &'static str,
    /// Stored in `Url` form: role launch URLs are compared after that
    /// normalization, which adds a root path's trailing slash.
    pub default_launch_url: &'static str,
}

pub(crate) const BUILTIN_GAMES: &[BuiltinGameDefinition] = &[
    BuiltinGameDefinition {
        id: "builtin-flyff-universe",
        key: "flyff-universe",
        name: "Flyff Universe",
        default_launch_url: DEFAULT_LAUNCH_URL,
    },
    BuiltinGameDefinition {
        id: "builtin-feifei-infinite-universe",
        key: "feifei-infinite-universe",
        name: "飞飞：无限宇宙",
        default_launch_url: "https://ffcli.ruiwoo.cn/",
    },
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameRecord {
    id: String,
    source: String,
    name: String,
    default_launch_url: String,
    created_at: String,
    updated_at: String,
}

pub fn validate_game_browser_settings(settings: &GameBrowserSettingsRecord) -> CoreResult<()> {
    one_of(
        &settings.fonts.mode,
        &["default", "custom"],
        "browser font mode",
    )?;
    one_of(
        &settings.fonts.cjk_variant,
        &["auto", "tc", "sc", "jp"],
        "browser font CJK variant",
    )?;
    if settings.fonts.preset_id.as_ref().is_some_and(|value| {
        value.is_empty()
            || value.len() > 64
            || !value.chars().all(|character| {
                character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
            })
    }) {
        return Err(CoreError::InvalidInput(
            "browser font preset is invalid".to_owned(),
        ));
    }
    for (slot, selection) in &settings.fonts.slots {
        if !matches!(
            slot.as_str(),
            "cjk" | "latin" | "numeric" | "monospace" | "math"
        ) {
            return Err(CoreError::InvalidInput(
                "browser font slot is invalid".to_owned(),
            ));
        }
        match selection {
            crate::model::BrowserFontSelectionRecord::System { family } => {
                if normalize_font_family(family).as_deref() != Some(family.as_str()) {
                    return Err(CoreError::InvalidInput(
                        "browser system font family is invalid".to_owned(),
                    ));
                }
            }
            crate::model::BrowserFontSelectionRecord::Google { catalog_id, family } => {
                if catalog_id.is_empty()
                    || catalog_id.len() > 64
                    || !crate::font_catalog::contains(catalog_id)
                    || !catalog_id.chars().all(|character| {
                        character.is_ascii_lowercase()
                            || character.is_ascii_digit()
                            || character == '-'
                    })
                {
                    return Err(CoreError::InvalidInput(
                        "browser Google font catalog id is invalid".to_owned(),
                    ));
                }
                if crate::font_catalog::is_custom_catalog_id(catalog_id) {
                    let valid_family = family.as_deref().is_some_and(|family| {
                        normalize_font_family(family).as_deref() == Some(family)
                            && crate::font_catalog::custom_catalog_id(family).as_deref()
                                == Some(catalog_id.as_str())
                    });
                    if !valid_family {
                        return Err(CoreError::InvalidInput(
                            "browser custom Google font family is invalid".to_owned(),
                        ));
                    }
                } else if family.is_some() {
                    return Err(CoreError::InvalidInput(
                        "browser curated Google font family is invalid".to_owned(),
                    ));
                }
            }
        }
    }
    one_of(
        &settings.macro_badge_position.horizontal_align,
        &["left", "center", "right"],
        "macro badge alignment",
    )?;
    if settings.macro_badge_position.horizontal_margin_px > 128
        || !settings
            .macro_badge_position
            .horizontal_margin_px
            .is_multiple_of(8)
        || settings.macro_badge_position.top_px > 320
        || !settings.macro_badge_position.top_px.is_multiple_of(8)
    {
        return Err(CoreError::InvalidInput(
            "macro badge position is invalid".to_owned(),
        ));
    }
    if !settings.macro_tool_button_position.is_valid() {
        return Err(CoreError::InvalidInput(
            "macro tool button position is invalid".to_owned(),
        ));
    }
    one_of(
        &settings.workspace.background,
        &["material", "black"],
        "workspace background",
    )?;
    if !matches!(settings.workspace.gap, 1 | 2 | 4 | 6 | 8 | 12 | 16) {
        return Err(CoreError::InvalidInput(
            "workspace gap is invalid".to_owned(),
        ));
    }
    if !is_background_frame_rate(settings.background_frame_rate) {
        return Err(CoreError::InvalidInput(
            "background frame rate is invalid".to_owned(),
        ));
    }
    validate_game_effects(&settings.effects)
}

fn is_background_frame_rate(value: u32) -> bool {
    matches!(value, 0 | 30 | 15 | 10)
}

fn validate_game_effects(effects: &crate::model::GameEffectSettingsRecord) -> CoreResult<()> {
    one_of(
        &effects.level,
        &["none", "light", "medium", "heavy", "hidden"],
        "game effect level",
    )?;
    if !matches!(effects.density, 100 | 75 | 50 | 25) {
        return Err(CoreError::InvalidInput(
            "game effect density is invalid".to_owned(),
        ));
    }
    Ok(())
}

pub fn normalize_game_browser_settings(
    mut settings: GameBrowserSettingsRecord,
) -> GameBrowserSettingsRecord {
    let font_smoothing_enabled = settings.fonts.font_smoothing_enabled;
    if !matches!(settings.fonts.mode.as_str(), "default" | "custom") {
        settings.fonts.mode = "default".to_owned();
    }
    if !matches!(
        settings.fonts.cjk_variant.as_str(),
        "auto" | "tc" | "sc" | "jp"
    ) {
        settings.fonts.cjk_variant = "auto".to_owned();
    }
    settings.fonts.preset_id = settings.fonts.preset_id.and_then(|value| {
        let normalized = value.trim().to_ascii_lowercase();
        (!normalized.is_empty()
            && normalized.len() <= 64
            && normalized.chars().all(|character| {
                character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
            }))
        .then_some(normalized)
    });
    settings.fonts.slots.retain(|slot, selection| {
        if !matches!(
            slot.as_str(),
            "cjk" | "latin" | "numeric" | "monospace" | "math"
        ) {
            return false;
        }
        match selection {
            crate::model::BrowserFontSelectionRecord::System { family } => {
                let Some(normalized) = normalize_font_family(family) else {
                    return false;
                };
                *family = normalized;
                true
            }
            crate::model::BrowserFontSelectionRecord::Google { catalog_id, family } => {
                let normalized = catalog_id.trim().to_ascii_lowercase();
                if normalized.is_empty()
                    || normalized.len() > 64
                    || !crate::font_catalog::contains(&normalized)
                    || !normalized.chars().all(|character| {
                        character.is_ascii_lowercase()
                            || character.is_ascii_digit()
                            || character == '-'
                    })
                {
                    return false;
                }
                if crate::font_catalog::is_custom_catalog_id(&normalized) {
                    let Some(normalized_family) = family.as_deref().and_then(normalize_font_family)
                    else {
                        return false;
                    };
                    if crate::font_catalog::custom_catalog_id(&normalized_family).as_deref()
                        != Some(normalized.as_str())
                    {
                        return false;
                    }
                    *family = Some(normalized_family);
                } else {
                    *family = None;
                }
                *catalog_id = normalized;
                true
            }
        }
    });
    if settings.fonts.mode == "default" {
        settings.fonts = default_browser_font_settings();
        settings.fonts.font_smoothing_enabled = font_smoothing_enabled;
    }
    if !matches!(
        settings.macro_badge_position.horizontal_align.as_str(),
        "left" | "center" | "right"
    ) {
        settings.macro_badge_position.horizontal_align = "center".to_owned();
    }
    if settings.macro_badge_position.horizontal_margin_px > 128
        || !settings
            .macro_badge_position
            .horizontal_margin_px
            .is_multiple_of(8)
    {
        settings.macro_badge_position.horizontal_margin_px = 8;
    }
    if settings.macro_badge_position.top_px > 320
        || !settings.macro_badge_position.top_px.is_multiple_of(8)
    {
        settings.macro_badge_position.top_px = 128;
    }
    if !settings.macro_tool_button_position.is_valid() {
        settings.macro_tool_button_position = Default::default();
    }
    if !matches!(settings.workspace.background.as_str(), "material" | "black") {
        settings.workspace.background = "material".to_owned();
    }
    if !matches!(settings.workspace.gap, 1 | 2 | 4 | 6 | 8 | 12 | 16) {
        settings.workspace.gap = 4;
    }
    if !matches!(
        settings.effects.level.as_str(),
        "none" | "light" | "medium" | "heavy" | "hidden"
    ) {
        settings.effects.level = "medium".to_owned();
    }
    if !matches!(settings.effects.density, 100 | 75 | 50 | 25) {
        settings.effects.density = 100;
    }
    if !is_background_frame_rate(settings.background_frame_rate) {
        settings.background_frame_rate = 0;
    }
    settings
}

fn normalize_font_family(value: &str) -> Option<String> {
    let normalized = value.split_whitespace().collect::<Vec<_>>().join(" ");
    (!normalized.is_empty() && normalized.len() <= 120 && !normalized.chars().any(char::is_control))
        .then_some(normalized)
}

pub fn normalize_macro_settings(mut settings: MacroSettingsRecord) -> MacroSettingsRecord {
    if settings.startup_delay_ms > 10_000 {
        settings.startup_delay_ms = 100;
    }
    if !(20..=1_000).contains(&settings.key_hold_ms) {
        settings.key_hold_ms = 30;
    }
    if !(10..=1_000).contains(&settings.post_input_delay_ms) {
        settings.post_input_delay_ms = 30;
    }
    if settings.default_loop_delay_ms > 86_400_000 {
        settings.default_loop_delay_ms = 1_000;
    }
    settings
}

pub fn validate_macro_settings(settings: &MacroSettingsRecord) -> CoreResult<()> {
    if settings.startup_delay_ms > 10_000
        || !(20..=1_000).contains(&settings.key_hold_ms)
        || !(10..=1_000).contains(&settings.post_input_delay_ms)
        || settings.default_loop_delay_ms > 86_400_000
    {
        return Err(CoreError::InvalidInput(
            "macro settings are invalid".to_owned(),
        ));
    }
    Ok(())
}

pub fn validate_legal_acceptance(acceptance: &LegalAcceptanceRecord) -> CoreResult<()> {
    if acceptance.schema_version != 1
        || chrono::DateTime::parse_from_rfc3339(&acceptance.accepted_at).is_err()
        || [
            &acceptance.accepted_fair_use_version,
            &acceptance.accepted_terms_version,
            &acceptance.acknowledged_privacy_version,
        ]
        .into_iter()
        .any(|value| value.trim().is_empty())
    {
        return Err(CoreError::InvalidInput(
            "legal acceptance is invalid".to_owned(),
        ));
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoleRecord {
    id: String,
    game_id: String,
    name: String,
    launch_url: String,
    notes: String,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default)]
    page_settings: Option<crate::model::RolePageSettingsRecord>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceRecord {
    id: String,
    name: String,
    template: String,
    slots: Vec<WorkspaceSlot>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceSlot {
    id: String,
    #[serde(default)]
    role_id: Option<String>,
    rect: NormalizedRect,
}

#[derive(Debug, Deserialize)]
struct NormalizedRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MacroRecord {
    id: String,
    #[serde(rename = "enabled")]
    _enabled: bool,
    #[serde(default)]
    #[serde(rename = "activationMode")]
    _activation_mode: Option<MacroActivationMode>,
    name: String,
    role_ids: Vec<String>,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default)]
    shortcut_source_scope: MacroShortcutSourceScope,
    repeat: ValidatedMacroRepeat,
    steps: Vec<MacroStep>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ValidatedMacroRepeat {
    Once,
    Loop {
        #[serde(rename = "intervalMs")]
        interval_ms: u32,
        #[serde(rename = "maxIterations", default)]
        max_iterations: Option<u32>,
        #[serde(rename = "maxDurationMs", default)]
        max_duration_ms: Option<u32>,
    },
}

#[derive(Debug, Deserialize)]
struct MacroStepPosition {
    #[serde(default)]
    unit: Option<String>,
    #[serde(rename = "xPercent")]
    #[serde(default)]
    x_percent: Option<f64>,
    #[serde(rename = "yPercent")]
    #[serde(default)]
    y_percent: Option<f64>,
    #[serde(rename = "xPx")]
    #[serde(default)]
    x_px: Option<f64>,
    #[serde(rename = "yPx")]
    #[serde(default)]
    y_px: Option<f64>,
    #[serde(rename = "xReferencePx")]
    #[serde(default)]
    x_reference_px: Option<f64>,
    #[serde(rename = "yReferencePx")]
    #[serde(default)]
    y_reference_px: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum MacroStep {
    Key {
        id: String,
        code: String,
        #[serde(default)]
        action: Option<String>,
        #[serde(rename = "durationMs", default)]
        duration_ms: Option<u32>,
    },
    Click {
        id: String,
        #[serde(flatten)]
        position: MacroStepPosition,
    },
    Scroll {
        id: String,
        #[serde(flatten)]
        position: MacroStepPosition,
        #[serde(rename = "deltaX")]
        delta_x: i32,
        #[serde(rename = "deltaY")]
        delta_y: i32,
    },
    Drag {
        id: String,
        #[serde(flatten)]
        position: MacroStepPosition,
        #[serde(rename = "toX")]
        to_x: f64,
        #[serde(rename = "toY")]
        to_y: f64,
        #[serde(rename = "durationMs")]
        duration_ms: u32,
    },
    Delay {
        id: String,
        ms: u32,
    },
    Macro {
        id: String,
        #[serde(rename = "macroId")]
        macro_id: String,
        #[serde(rename = "callMode")]
        #[serde(default)]
        call_mode: Option<String>,
    },
}

pub fn validate_collection_record(collection: StateCollection, value: &Value) -> CoreResult<()> {
    match collection {
        StateCollection::Games => validate_game(decode(value, "game")?),
        StateCollection::Roles => validate_role(decode(value, "role")?),
        StateCollection::LaunchWorkspaces => validate_workspace(decode(value, "workspace")?),
        StateCollection::GameWindows => {
            normalize_game_window(decode(value, "game window")?).map(|_| ())
        }
        StateCollection::Macros => validate_macro(decode(value, "macro")?),
    }
}
