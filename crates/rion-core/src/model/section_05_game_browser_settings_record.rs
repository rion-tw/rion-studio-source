#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct GameBrowserSettingsRecord {
    pub fonts: BrowserFontSettingsRecord,
    pub macro_badge_position: MacroBadgePositionRecord,
    #[serde(default)]
    pub macro_tool_button_position: MacroToolButtonPositionRecord,
    #[serde(default)]
    pub macro_overlay: MacroOverlaySettingsRecord,
    pub workspace: WorkspaceAppearanceSettingsRecord,
    #[serde(default)]
    pub effects: GameEffectSettingsRecord,
    /// Frames per second a game page may draw while the player is working in
    /// another window or role. 0 leaves every page at full speed.
    #[serde(default)]
    #[ts(type = "0 | 30 | 15 | 10")]
    pub background_frame_rate: u32,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct GameBrowserSettingsPatchRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub macro_badge_position: Option<MacroBadgePositionRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub macro_tool_button_position: Option<MacroToolButtonPositionRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub macro_overlay: Option<MacroOverlaySettingsPatchRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub workspace: Option<WorkspaceAppearanceSettingsRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub effects: Option<GameEffectSettingsRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "0 | 30 | 15 | 10")]
    pub background_frame_rate: Option<u32>,
}

/// Game-page WebGL effect dimming. Disabled pages receive no shader hooks at
/// all; an enabled page applies later level changes without a reload.
#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct GameEffectSettingsRecord {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_game_effect_level")]
    #[ts(type = "\"none\" | \"light\" | \"medium\" | \"heavy\" | \"hidden\"")]
    pub level: String,
    #[serde(default = "default_true")]
    pub dim_bright_skills: bool,
    #[serde(default)]
    pub hide_hit_effects: bool,
    /// Percent of a repeated effect particle's copies drawn per frame.
    #[serde(default = "default_game_effect_density")]
    #[ts(type = "100 | 75 | 50 | 25")]
    pub density: u32,
}

/// How one role's game page differs from the shared page settings.
#[derive(Debug, Clone, Default, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RolePageSettingsRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub effects: Option<GameEffectSettingsRecord>,
    /// Shows the page's own fonts instead of the fonts chosen in Settings.
    #[serde(default)]
    pub original_fonts: bool,
    /// Draws at full speed even while the player works in another role.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub full_frame_rate: bool,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RolePageProjectionRecord {
    pub role_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub effects: Option<GameEffectSettingsRecord>,
    pub full_frame_rate: bool,
}

fn default_game_effect_level() -> String {
    "medium".to_owned()
}

fn default_game_effect_density() -> u32 {
    100
}

impl Default for GameEffectSettingsRecord {
    fn default() -> Self {
        Self {
            enabled: false,
            level: default_game_effect_level(),
            dim_bright_skills: true,
            hide_hit_effects: false,
            density: default_game_effect_density(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct BrowserFontSettingsRecord {
    #[ts(type = "\"default\" | \"custom\"")]
    pub mode: String,
    #[serde(default = "default_browser_font_smoothing_enabled")]
    pub font_smoothing_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub preset_id: Option<String>,
    #[serde(default = "default_browser_font_cjk_variant")]
    #[ts(type = "\"auto\" | \"tc\" | \"sc\" | \"jp\"")]
    pub cjk_variant: String,
    #[serde(default)]
    #[ts(
        type = "Partial<Record<\"cjk\" | \"latin\" | \"numeric\" | \"monospace\" | \"math\", { source: \"system\", family: string } | { source: \"google\", catalogId: string, family?: string }>>"
    )]
    pub slots: std::collections::HashMap<String, BrowserFontSelectionRecord>,
}

fn default_browser_font_cjk_variant() -> String {
    "auto".to_owned()
}

fn default_browser_font_smoothing_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(
    tag = "source",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum BrowserFontSelectionRecord {
    System {
        family: String,
    },
    Google {
        catalog_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        family: Option<String>,
    },
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct BrowserFontCatalogEntryRecord {
    pub catalog_id: String,
    pub family: String,
    #[ts(type = "\"sans\" | \"serif\" | \"handwriting\" | \"display\" | \"monospace\" | \"math\"")]
    pub category: String,
    #[ts(type = "Array<\"latin\" | \"tc\" | \"sc\" | \"jp\" | \"math\">")]
    pub scripts: Vec<String>,
    pub weights: Vec<u16>,
    #[ts(type = "\"body\" | \"accent\" | \"technical\"")]
    pub usage: String,
    pub installed: bool,
    #[ts(type = "number")]
    pub cached_bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct BrowserFontInstallResultRecord {
    pub catalog_id: String,
    pub installed: bool,
    #[ts(type = "number")]
    pub cached_bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct BrowserFontRuntimeFaceRecord {
    pub catalog_id: String,
    pub family: String,
    pub style: String,
    pub weight: String,
    pub unicode_range: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct BrowserFontRuntimePayloadRecord {
    pub settings: BrowserFontSettingsRecord,
    pub faces: Vec<BrowserFontRuntimeFaceRecord>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroBadgePositionRecord {
    #[ts(type = "\"left\" | \"center\" | \"right\"")]
    pub horizontal_align: String,
    pub horizontal_margin_px: u32,
    pub top_px: u32,
}

/// Where the in-game macro tools button sits, as basis points of the distance
/// it can travel inside the role viewport. A share instead of pixels keeps the
/// button reachable in every slot size, window size, and page zoom.
#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroToolButtonPositionRecord {
    pub x_basis_points: u32,
    pub y_basis_points: u32,
}

impl MacroToolButtonPositionRecord {
    pub const MAX_BASIS_POINTS: u32 = 10_000;

    pub(crate) fn is_valid(&self) -> bool {
        self.x_basis_points <= Self::MAX_BASIS_POINTS
            && self.y_basis_points <= Self::MAX_BASIS_POINTS
    }
}

impl Default for MacroToolButtonPositionRecord {
    /// The top-right corner, where the button sat before it could be moved.
    fn default() -> Self {
        Self {
            x_basis_points: Self::MAX_BASIS_POINTS,
            y_basis_points: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroOverlaySettingsRecord {
    pub show_tool_button: bool,
    pub show_running_badges: bool,
    pub show_click_markers: bool,
}

impl<'de> Deserialize<'de> for MacroOverlaySettingsRecord {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = serde_json::Value::deserialize(deserializer)?;
        let field = |key| value.get(key).and_then(serde_json::Value::as_bool).unwrap_or(true);
        Ok(Self {
            show_tool_button: field("showToolButton"),
            show_running_badges: field("showRunningBadges"),
            show_click_markers: field("showClickMarkers"),
        })
    }
}

impl Default for MacroOverlaySettingsRecord {
    fn default() -> Self {
        Self {
            show_tool_button: true,
            show_running_badges: true,
            show_click_markers: true,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroOverlaySettingsPatchRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub show_tool_button: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub show_running_badges: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub show_click_markers: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct WorkspaceAppearanceSettingsRecord {
    #[ts(type = "\"material\" | \"black\"")]
    pub background: String,
    #[ts(type = "1 | 2 | 4 | 6 | 8 | 12 | 16")]
    pub gap: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroSettingsRecord {
    pub startup_delay_ms: u32,
    pub key_hold_ms: u32,
    pub post_input_delay_ms: u32,
    pub default_loop_delay_ms: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RuntimeWindowPreferencesRecord {
    #[serde(default)]
    pub always_hide_tab_close_button: bool,
    /// Keeps every game window above windows of other applications.
    #[serde(default)]
    pub always_on_top: bool,
    pub always_show_toolbar_in_full_screen: bool,
    #[serde(default = "default_true")]
    pub restore_game_windows_on_startup: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RuntimeRestoreTabRecord {
    #[ts(type = "\"role\" | \"workspace\"")]
    pub tab_type: String,
    pub source_id: String,
    pub name: String,
    pub role_ids: Vec<String>,
    pub hidden: bool,
    pub audio_muted: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RuntimeRestoreWindowRecord {
    pub id: String,
    pub target_display: DisplayTargetRecord,
    pub was_visible: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub active_source_id: Option<String>,
    pub tabs: Vec<RuntimeRestoreTabRecord>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RuntimeRestoreSessionRecord {
    pub schema_version: u8,
    #[serde(default)]
    pub session_generation: u32,
    pub updated_at: String,
    pub clean_exit: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_focused_window_id: Option<String>,
    #[serde(default)]
    pub restore_in_progress_window_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub live_window_ids: Option<Vec<String>>,
    // Kept only as a one-version migration input. GameWindow records are the
    // authoritative source of restorable windows and tabs.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub windows: Vec<RuntimeRestoreWindowRecord>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LegalAcceptanceRecord {
    pub accepted_at: String,
    pub accepted_fair_use_version: String,
    pub accepted_terms_version: String,
    pub acknowledged_privacy_version: String,
    pub schema_version: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LegalDocumentVersionsRecord {
    pub fair_use: String,
    pub privacy: String,
    pub terms: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LegalAcceptDocumentsInputRecord {
    pub fair_use_version: String,
    pub privacy_version: String,
    pub terms_version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LegalAcceptanceStatusRecord {
    pub current_versions: LegalDocumentVersionsRecord,
    pub is_accepted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accepted_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accepted_fair_use_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accepted_terms_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub acknowledged_privacy_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct SystemFontFamilyRecord {
    pub family: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct WindowsGraphicsEventRecord {
    pub event_id: u32,
    pub provider: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct WindowsGraphicsEventCollectionRecord {
    pub available: bool,
    pub events: Vec<WindowsGraphicsEventRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

impl LogLevel {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Debug => "debug",
            Self::Info => "info",
            Self::Warn => "warn",
            Self::Error => "error",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum LogSource {
    Main,
    Preload,
    Renderer,
    Ipc,
    Browser,
    Extension,
    Macro,
    Persistence,
    Update,
}

impl LogSource {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Preload => "preload",
            Self::Renderer => "renderer",
            Self::Ipc => "ipc",
            Self::Browser => "browser",
            Self::Extension => "extension",
            Self::Macro => "macro",
            Self::Persistence => "persistence",
            Self::Update => "update",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LogErrorDetails {
    pub name: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub stack: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cause: Option<Box<LogErrorDetails>>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LogCaptureRecord {
    pub level: LogLevel,
    pub source: LogSource,
    pub event: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, rename = "contextRawJson")]
    pub context_raw_json: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<LogErrorDetails>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LogEntry {
    pub id: String,
    pub timestamp: String,
    pub level: LogLevel,
    pub source: LogSource,
    pub event: String,
    pub message: String,
    pub session_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub build_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub application_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub runtime_contract_version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub packaged: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[ts(type = "Record<string, unknown>")]
    pub context: Option<BTreeMap<String, Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<LogErrorDetails>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LogQuery {
    #[serde(default)]
    #[ts(optional)]
    pub levels: Option<Vec<LogLevel>>,
    #[serde(default)]
    #[ts(optional)]
    pub sources: Option<Vec<LogSource>>,
    #[ts(optional)]
    pub from: Option<String>,
    #[ts(optional)]
    pub to: Option<String>,
    #[ts(optional)]
    pub search: Option<String>,
    #[ts(optional)]
    pub cursor: Option<String>,
    #[ts(optional)]
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LogPageRecord {
    pub entries: Vec<LogEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LogStorageStatusRecord {
    pub current_level: LogLevel,
    #[ts(type = "number")]
    pub entry_count: u64,
    #[ts(type = "number")]
    pub file_count: u64,
    #[ts(type = "number")]
    pub total_bytes: u64,
    pub oldest_timestamp: Option<String>,
    pub newest_timestamp: Option<String>,
    pub newest_debug_timestamp: Option<String>,
    #[ts(type = "number")]
    pub debug_entry_count: u64,
    #[ts(type = "number")]
    pub info_entry_count: u64,
    #[ts(type = "number")]
    pub warn_entry_count: u64,
    #[ts(type = "number")]
    pub error_entry_count: u64,
    pub retention_days: u32,
    #[ts(type = "number")]
    pub max_bytes: u64,
    pub directory: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct DiagnosticDisplayRecord {
    pub bounds: StatePixelBoundsRecord,
    pub resolution: StateResolutionRecord,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum WebGlExecutionPath {
    WebContentDirect,
    GpuProcess,
    EngineManaged,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum WebGlCommandBatchingStatus {
    VerifiedAvailable,
    VerifiedAbsent,
    #[default]
    Unknown,
    NotApplicable,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum PerformanceTargetStatus {
    Passed,
    Failed,
    Indeterminate,
    #[default]
    NotRun,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ApplicationDiagnosticsSnapshotRecord {
    pub application_name: String,
    pub application_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub build_commit: Option<String>,
    pub packaged: bool,
    pub engine: ResolvedBrowserEngine,
    pub engine_version: String,
    pub shell: String,
    pub shell_version: String,
    pub locale: String,
    pub system_version: String,
    pub displays: Vec<DiagnosticDisplayRecord>,
    pub gpu_feature_status_raw_json: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub gpu_info_raw_json: Option<String>,
    pub native_runtime: SystemRuntimeDiagnosticsRecord,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct DiagnosticExportResultRecord {
    pub file_path: String,
    pub log_file_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub collection_error_codes: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct LatencySummaryRecord {
    pub max_ms: f64,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub sample_count: u32,
}
