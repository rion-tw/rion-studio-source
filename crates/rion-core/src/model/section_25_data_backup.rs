// Online backups of the local databases. Rust owns their storage and retention.
#[derive(Debug, Clone, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct DataBackupRecord {
    pub id: String,
    pub created_at: String,
    pub label: String,
    pub app_version: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
}
