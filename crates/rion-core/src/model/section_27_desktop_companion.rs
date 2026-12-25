/// Device-local choices that never leave this computer with a portable export.
#[derive(Debug, Clone, Default, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct DesktopPreferencesRecord {
    /// Shows operating-system notifications for crashes, failed Macros, finished
    /// timers and finished downloads.
    #[serde(default)]
    pub system_notifications: bool,
    /// Electron accelerator that shows or hides every Rion Studio window.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub window_toggle_shortcut: Option<String>,
    /// Continuous play time between two break reminders.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub break_reminder_minutes: Option<u32>,
    #[serde(default)]
    pub auto_update_extensions: bool,
    /// Websites the person added to the workspace Web start page.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<WebShortcutRecord>>")]
    pub web_shortcuts: Vec<WebShortcutRecord>,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct WebShortcutRecord {
    pub name: String,
    pub url: String,
}

/// One reminder a person started from inside a game page. It never sends input.
#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RoleTimerRecord {
    pub id: String,
    pub role_id: String,
    pub duration_seconds: u32,
    pub ends_at: String,
    pub elapsed: bool,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct PlayTimeTotalsRecord {
    #[ts(type = "number")]
    pub today_ms: u64,
    /// The last seven local days, today included.
    #[ts(type = "number")]
    pub week_ms: u64,
    #[ts(type = "number")]
    pub total_ms: u64,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct PlayTimeRoleRecord {
    pub role_id: String,
    pub totals: PlayTimeTotalsRecord,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct PlayTimeSummaryRecord {
    /// Time with at least one Role running; parallel Roles count once.
    pub overall: PlayTimeTotalsRecord,
    pub roles: Vec<PlayTimeRoleRecord>,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct DeletionUndoResultRecord {
    pub restored_count: u32,
}

#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct RoleScreenshotRecord {
    pub file_name: String,
    pub path: String,
}
