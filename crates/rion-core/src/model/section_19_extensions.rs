#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionSnapshotRecord {
    #[ts(type = "number")]
    pub revision: u64,
    pub installed: Vec<ExtensionPackageRecord>,
    pub roles: Vec<ExtensionRoleRecord>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionPackageRecord {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, rename = "iconDataUrl")]
    pub icon_data_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, rename = "sizeBytes", type = "number")]
    pub size_bytes: Option<u64>,
    pub permissions: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, rename = "requiredApiPermissions")]
    pub required_api_permissions: Option<Vec<String>>,
    /// Absent until the installed manifest has been read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pages: Option<ExtensionPagesRecord>,
    pub sha256: String,
    pub directory: String,
    pub enabled_role_ids: Vec<String>,
    #[serde(default)]
    pub apply_to_all_roles: bool,
    pub removed: bool,
    /// Installed from a file the user chose, so the store never updates it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub imported: bool,
    /// A newer version that waits because it asks for more access.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, rename = "pendingUpdate")]
    pub pending_update: Option<ExtensionPendingUpdateRecord>,
    /// Replaced versions that a running role may still be using.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<String>>", rename = "supersededDirectories")]
    pub superseded_directories: Vec<String>,
}

/// What a person can open while a role runs the extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionPagesRecord {
    /// The extension has a toolbar button: its popup, or a click it handles.
    pub action: bool,
    pub options: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionPendingUpdateRecord {
    pub version: String,
    pub added_permissions: Vec<String>,
}

/// How a check for newer extension versions ended.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionUpdateSummaryRecord {
    pub updated_ids: Vec<String>,
    pub waiting_ids: Vec<String>,
    pub failed_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionRoleRecord {
    pub role_id: String,
    pub lease_id: String,
    pub extension_ids: Vec<String>,
    pub status: String,
    /// Each package's own terminal once the lease completes; a package absent
    /// from a completed lease was never attempted because another package
    /// stopped the Role's load.
    #[serde(default)]
    pub outcomes: Vec<ExtensionLoadOutcomeRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionLoadOutcomeRecord {
    pub extension_id: String,
    pub status: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionPreparedRecord {
    pub operation_id: String,
    pub package: ExtensionPackageRecord,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub enum ExtensionCommand {
    Snapshot,
    Prepare {
        id: String,
        operation_id: String,
    },
    /// Stages a package file chosen in the native file dialog.
    Import {
        path: String,
        operation_id: String,
    },
    Cancel {
        operation_id: String,
    },
    Install {
        operation_id: String,
        role_ids: Vec<String>,
        #[serde(default)]
        apply_to_all_roles: bool,
    },
    Configure {
        id: String,
        role_ids: Vec<String>,
        #[serde(default)]
        apply_to_all_roles: bool,
    },
    Remove {
        id: String,
    },
    /// Checks every installed extension, or approves one waiting update.
    Update {
        operation_id: String,
        #[serde(default)]
        #[ts(optional)]
        approved_id: Option<String>,
    },
    Acquire {
        role_id: String,
    },
    Complete {
        role_id: String,
        lease_id: String,
        status: String,
        outcomes: Vec<ExtensionLoadOutcomeRecord>,
    },
    Release {
        role_id: String,
        lease_id: String,
    },
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/shared/generated/")]
pub struct ExtensionResultRecord {
    pub snapshot: ExtensionSnapshotRecord,
    pub prepared: Option<ExtensionPreparedRecord>,
    pub lease: Option<ExtensionRoleRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub update: Option<ExtensionUpdateSummaryRecord>,
}
