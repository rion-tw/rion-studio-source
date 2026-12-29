//! Rust-owned extension packages and per-role desired configuration.
mod crx;
mod error;
mod package;
mod permissions;
mod update;

use crate::model::{ExtensionPackageRecord, ExtensionPreparedRecord, ExtensionRoleRecord};
pub(crate) use error::ExtensionPackageError;
use error::Result;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, atomic::AtomicBool},
};
pub(crate) use update::{added_permissions, is_newer, latest_version};

#[derive(Default)]
pub(crate) struct ExtensionRuntime {
    pub downloads: HashMap<String, Arc<AtomicBool>>,
    pub prepared: HashMap<String, (ExtensionPreparedRecord, tempfile::TempDir)>,
    pub roles: HashMap<String, ExtensionRoleRecord>,
    /// Running roles with a loaded extension that has something to open.
    pub roles_with_pages: HashSet<String>,
    pub revision: u64,
    pub cancelled: HashSet<String>,
    pub updating: bool,
}

pub(crate) fn prepare(
    root: &std::path::Path,
    id: &str,
    operation: &str,
    cancelled: &AtomicBool,
) -> Result<(ExtensionPreparedRecord, tempfile::TempDir)> {
    let bytes = package::download(id, cancelled)?;
    prepare_downloaded(root, id, operation, cancelled, &bytes)
}

/// Stages a `.crx` or `.zip` file the user chose.
pub(crate) fn prepare_imported(
    root: &std::path::Path,
    path: &std::path::Path,
    operation: &str,
    cancelled: &AtomicBool,
) -> Result<(ExtensionPreparedRecord, tempfile::TempDir)> {
    let bytes = package::read_imported(path)?;
    let (mut prepared, directory) = stage(root, operation, |directory| {
        package::unpack_imported(&bytes, directory, cancelled)
    })?;
    prepared.package.imported = true;
    Ok((prepared, directory))
}

fn prepare_downloaded(
    root: &std::path::Path,
    id: &str,
    operation: &str,
    cancelled: &AtomicBool,
    bytes: &[u8],
) -> Result<(ExtensionPreparedRecord, tempfile::TempDir)> {
    stage(root, operation, |directory| {
        Ok((
            id.to_owned(),
            package::unpack(bytes, id, directory, cancelled)?,
        ))
    })
}

fn stage(
    root: &std::path::Path,
    operation: &str,
    unpack: impl FnOnce(&std::path::Path) -> Result<(String, package::UnpackedPackage)>,
) -> Result<(ExtensionPreparedRecord, tempfile::TempDir)> {
    let base = root.join("extensions");
    std::fs::create_dir_all(&base)?;
    let directory = tempfile::Builder::new()
        .prefix(&rion_platform::claim_staging_prefix(&base, "staging-"))
        .tempdir_in(base)?;
    let (id, (manifest, sha256, metadata)) = unpack(directory.path())?;
    let mut permissions: Vec<String> = [
        "permissions",
        "host_permissions",
        "optional_permissions",
        "optional_host_permissions",
    ]
    .iter()
    .flat_map(|key| manifest[*key].as_array().into_iter().flatten())
    .filter_map(|v| v.as_str().map(str::to_owned))
    .collect();
    for script in manifest["content_scripts"].as_array().into_iter().flatten() {
        for origin in script["matches"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str())
        {
            permissions.push(origin.to_owned());
        }
    }
    permissions.sort();
    permissions.dedup();
    Ok((
        ExtensionPreparedRecord {
            operation_id: operation.to_owned(),
            package: crate::model::ExtensionPackageRecord {
                name: package::display_name(&manifest, directory.path(), &id),
                id,
                version: manifest["version"].as_str().unwrap().to_owned(),
                description: Some(metadata.description),
                icon_data_url: metadata.icon_data_url,
                size_bytes: Some(metadata.size_bytes),
                permissions,
                required_api_permissions: Some(permissions::required_api_permissions(&manifest)?),
                pages: Some(package::manifest_pages(&manifest)),
                sha256,
                directory: directory.path().to_string_lossy().into_owned(),
                enabled_role_ids: Vec::new(),
                apply_to_all_roles: false,
                removed: false,
                imported: false,
                pending_update: None,
                superseded_directories: Vec::new(),
            },
        },
        directory,
    ))
}

/// Resolves a catalogue record's directory to a real path that is a direct
/// child of the managed `extensions` root.
///
/// The comparison is made on canonical paths on both sides. A lexical
/// `Path::parent()` check is not a containment proof: `..` is an ordinary
/// path component, so `<user_data>/extensions/..` has `<user_data>/extensions`
/// as its lexical parent while actually naming `<user_data>` itself.
pub(crate) fn managed_package_directory(
    user_data_dir: &std::path::Path,
    directory: &str,
) -> Result<std::path::PathBuf> {
    let managed_root = std::fs::canonicalize(user_data_dir.join("extensions"))?;
    let directory = std::path::Path::new(directory);
    let directory = match std::fs::canonicalize(directory) {
        // An already deleted package still has a provable place, so an
        // interrupted removal can finish.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let (Some(parent), Some(name)) = (directory.parent(), directory.file_name()) else {
                return Err(error.into());
            };
            std::fs::canonicalize(parent)?.join(name)
        }
        canonical => canonical?,
    };
    if directory.parent() != Some(managed_root.as_path()) {
        return Err(ExtensionPackageError::PackageInvalid);
    }
    Ok(directory)
}

pub(crate) fn backfill_metadata(
    user_data_dir: &std::path::Path,
    record: &mut ExtensionPackageRecord,
) -> Result<bool> {
    let needs_display = record.description.is_none() || record.size_bytes.is_none();
    let needs_manifest = record.required_api_permissions.is_none() || record.pages.is_none();
    if !needs_display && !needs_manifest {
        return Ok(false);
    }
    let directory = managed_package_directory(user_data_dir, &record.directory)?;
    // Gather every fallible value before changing the durable record.
    let manifest = if needs_manifest {
        Some(package::installed_manifest(&directory)?)
    } else {
        None
    };
    let required = match &manifest {
        Some(manifest) if record.required_api_permissions.is_none() => {
            Some(permissions::required_api_permissions(manifest)?)
        }
        _ => None,
    };
    let metadata = if needs_display {
        Some(package::installed_metadata(&directory)?)
    } else {
        None
    };
    let mut changed = false;
    if let Some(required) = required {
        record.required_api_permissions = Some(required);
        changed = true;
    }
    if let (None, Some(manifest)) = (record.pages, &manifest) {
        record.pages = Some(package::manifest_pages(manifest));
        changed = true;
    }
    let Some(metadata) = metadata else {
        return Ok(changed);
    };
    if record.description.is_none() {
        record.description = Some(metadata.description);
        changed = true;
    }
    if record.icon_data_url.is_none() {
        record.icon_data_url = metadata.icon_data_url;
        changed |= record.icon_data_url.is_some();
    }
    if record.size_bytes.is_none() {
        record.size_bytes = Some(metadata.size_bytes);
        changed = true;
    }
    Ok(changed)
}

#[cfg(test)]
mod tests;
