/// One finished top-level Macro invocation, kept for the current app session.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroRunRecord {
    pub id: String,
    pub macro_id: String,
    pub macro_name: String,
    pub role_ids: Vec<String>,
    pub started_at: String,
    pub ended_at: String,
    /// Completed rounds of the Role that got furthest.
    pub iterations: u32,
    #[ts(type = "\"completed\" | \"stopped\" | \"restarted\" | \"failed\"")]
    pub outcome: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub failed_role_id: Option<String>,
    /// Started from the editor with unsaved content.
    pub trial: bool,
}

/// Runs unsaved editor content once without touching the stored Macro.
#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct MacroTrialRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub macro_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub source_role_id: Option<String>,
    pub input: MacroCreateInputRecord,
}
