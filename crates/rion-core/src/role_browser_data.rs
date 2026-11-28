use std::{
    fs,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

use crate::{
    error::{CoreError, CoreResult},
    model::RolePathsRecord,
};
use sha2::{Digest, Sha256};

const REMOVE_RETRIES: usize = 8;
const REMOVE_RETRY_DELAY: Duration = Duration::from_millis(100);
const RETIRED_LOCAL_STORAGE_REPLAY_FILES: [&str; 3] = [
    "local-storage-sync-v1.enc",
    "local-storage-sync-v2.enc",
    "local-storage-checkpoint.enc",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DeleteQuarantineOutcome {
    DeferredByWindowsLock,
    Quarantined(bool),
}

pub fn paths(user_data_dir: &Path, role_id: &str) -> CoreResult<RolePathsRecord> {
    validate_role_id(role_id)?;
    let browser_directory = browser_directory(user_data_dir, role_id);
    let browser_user_data_dir = PathBuf::from(
        crate::chromium_path::engine_path(&browser_directory).ok_or_else(|| {
            CoreError::InvalidInput("The role browser path is not valid UTF-8.".to_owned())
        })?,
    );
    Ok(RolePathsRecord {
        browser_user_data_dir: browser_user_data_dir.to_string_lossy().into_owned(),
        system_browser_data_dir: browser_user_data_dir
            .join("system")
            .to_string_lossy()
            .into_owned(),
        webview2_user_data_dir: browser_user_data_dir
            .join("webview2")
            .to_string_lossy()
            .into_owned(),
        chromium_user_data_dir: crate::chromium_path::engine_path(&chromium_directory(
            user_data_dir,
            role_id,
        )?)
        .ok_or_else(|| {
            CoreError::InvalidInput("The role browser path is not valid UTF-8.".to_owned())
        })?,
        webkit_data_store_key: format!("role:{role_id}:wkwebview"),
        webkit_data_store_identifier: webkit_data_store_identifier(role_id),
    })
}

/// Rust-owned continuation chooses a session within the existing role tree.
/// A missing choice retains the historical path; malformed choices never fall back.
pub(crate) fn chromium_directory(data: &Path, role: &str) -> CoreResult<PathBuf> {
    validate_role_id(role)?;
    let browser = browser_directory(data, role);
    let marker = browser.join(".rion-session-choice");
    match fs::symlink_metadata(&marker) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(browser.join("chromium"));
        }
        Err(_) => {
            return Err(crate::session_recovery::error(
                "RECOVERY_FRESH_EVIDENCE_INVALID",
            ));
        }
        Ok(metadata) if !metadata.is_file() || metadata.len() != 36 => {
            return Err(crate::session_recovery::error(
                "RECOVERY_FRESH_EVIDENCE_INVALID",
            ));
        }
        Ok(_) => {}
    }
    let mut file = crate::session_source::snapshot::open_file(&marker)
        .map_err(crate::session_recovery::error)?;
    let mut bytes = Vec::new();
    use std::io::Read;
    (&mut file)
        .take(37)
        .read_to_end(&mut bytes)
        .map_err(|_| crate::session_recovery::error("RECOVERY_FRESH_EVIDENCE_INVALID"))?;
    rion_platform::verify_open_file_identity(&marker, &file)
        .map_err(|_| crate::session_recovery::error("RECOVERY_FRESH_EVIDENCE_INVALID"))?;
    let attempt = std::str::from_utf8(&bytes)
        .map_err(|_| crate::session_recovery::error("RECOVERY_FRESH_EVIDENCE_INVALID"))?;
    crate::session_recovery::uuid(attempt)?;
    Ok(browser.join("sessions").join(attempt).join("chromium"))
}

fn webkit_data_store_identifier(role_id: &str) -> String {
    let digest = Sha256::digest(format!("rion-studio:wkwebsite-data-store:{role_id}"));
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    // RFC 9562 UUIDv8 is reserved for application-defined deterministic UUIDs.
    bytes[6] = (bytes[6] & 0x0f) | 0x80;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    uuid::Uuid::from_bytes(bytes).to_string()
}

pub fn ensure(user_data_dir: &Path, role_id: &str) -> CoreResult<RolePathsRecord> {
    let paths = paths(user_data_dir, role_id)?;
    fs::create_dir_all(&paths.browser_user_data_dir)
        .map_err(|error| io_error(Path::new(&paths.browser_user_data_dir), error))?;
    for directory in [
        &paths.system_browser_data_dir,
        &paths.webview2_user_data_dir,
        &paths.chromium_user_data_dir,
    ] {
        fs::create_dir_all(directory).map_err(|error| io_error(Path::new(directory), error))?;
    }
    Ok(paths)
}

pub fn reset(user_data_dir: &Path, role_id: &str) -> CoreResult<RolePathsRecord> {
    let paths = paths(user_data_dir, role_id)?;
    let directory = Path::new(&paths.browser_user_data_dir);
    remove_with_retry(directory)?;
    ensure(user_data_dir, role_id)
}

pub fn remove(user_data_dir: &Path, role_id: &str) -> CoreResult<()> {
    validate_role_id(role_id)?;
    remove_with_retry(&user_data_dir.join("roles").join(role_id))
}

/// Removes only retired role-to-role synchronization caches and the automatic
/// LocalStorage replay checkpoint. Native WebView storage, cookie checkpoints,
/// and every other role file are deliberately left untouched. Failures are
/// returned as warnings so a transient Windows file lock cannot prevent
/// application startup; the next startup retries them.
pub fn retire_local_storage_replay_artifacts(user_data_dir: &Path) -> Vec<String> {
    let roles_directory = user_data_dir.join("roles");
    let entries = match fs::read_dir(&roles_directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(error) => {
            return vec![format!("{}: {error}", roles_directory.display())];
        }
    };
    let mut warnings = Vec::new();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                warnings.push(format!("{}: {error}", roles_directory.display()));
                continue;
            }
        };
        let role_directory = entry.path();
        if entry.file_type().map_or(true, |file_type| {
            !file_type.is_dir() || file_type.is_symlink()
        }) {
            continue;
        }
        let system_directory = role_directory.join("browser").join("system");
        if fs::symlink_metadata(&system_directory).map_or(true, |metadata| {
            !metadata.is_dir() || metadata.file_type().is_symlink()
        }) {
            continue;
        }
        for file_name in RETIRED_LOCAL_STORAGE_REPLAY_FILES {
            let path = system_directory.join(file_name);
            match fs::symlink_metadata(&path) {
                Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => {
                    if let Err(error) = fs::remove_file(&path) {
                        warnings.push(format!("{}: {error}", path.display()));
                    }
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => warnings.push(format!("{}: {error}", path.display())),
            }
        }
    }
    warnings
}

#[cfg(test)]
pub fn quarantine(user_data_dir: &Path, role_id: &str, operation_id: &str) -> CoreResult<bool> {
    match quarantine_for_delete_inner(user_data_dir, role_id, operation_id, false)? {
        DeleteQuarantineOutcome::Quarantined(had_directory) => Ok(had_directory),
        DeleteQuarantineOutcome::DeferredByWindowsLock => {
            unreachable!("strict quarantine defers no locks")
        }
    }
}

pub(crate) fn quarantine_for_delete(
    user_data_dir: &Path,
    role_id: &str,
    operation_id: &str,
) -> CoreResult<DeleteQuarantineOutcome> {
    quarantine_for_delete_inner(user_data_dir, role_id, operation_id, true)
}

pub(crate) fn quarantine_for_clear(
    user_data_dir: &Path,
    role_id: &str,
    operation_id: &str,
) -> CoreResult<DeleteQuarantineOutcome> {
    quarantine_for_delete_inner(user_data_dir, role_id, operation_id, true)
}

fn quarantine_for_delete_inner(
    user_data_dir: &Path,
    role_id: &str,
    operation_id: &str,
    defer_windows_lock: bool,
) -> CoreResult<DeleteQuarantineOutcome> {
    validate_role_id(role_id)?;
    validate_operation_id(operation_id)?;
    let source = user_data_dir.join("roles").join(role_id);
    if !source.exists() {
        return Ok(DeleteQuarantineOutcome::Quarantined(false));
    }
    let target = quarantine_directory(user_data_dir, operation_id);
    if target.exists() {
        return Err(CoreError::Platform(format!(
            "role quarantine already exists: {}",
            target.display()
        )));
    }
    let parent = target
        .parent()
        .ok_or_else(|| CoreError::Internal("role quarantine has no parent".to_owned()))?;
    fs::create_dir_all(parent).map_err(|error| io_error(parent, error))?;
    match fs::rename(&source, &target) {
        Ok(()) => Ok(DeleteQuarantineOutcome::Quarantined(true)),
        Err(error) if defer_windows_lock && windows_delete_lock(&error) => {
            Ok(DeleteQuarantineOutcome::DeferredByWindowsLock)
        }
        Err(error) => Err(io_error(&source, error)),
    }
}

#[cfg(windows)]
fn windows_delete_lock(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::PermissionDenied
        || matches!(error.raw_os_error(), Some(5) | Some(32))
}

#[cfg(not(windows))]
fn windows_delete_lock(_error: &std::io::Error) -> bool {
    false
}

pub fn restore_quarantine(
    user_data_dir: &Path,
    role_id: &str,
    operation_id: &str,
) -> CoreResult<()> {
    validate_role_id(role_id)?;
    validate_operation_id(operation_id)?;
    let source = quarantine_directory(user_data_dir, operation_id);
    if !source.exists() {
        return Ok(());
    }
    let target = user_data_dir.join("roles").join(role_id);
    if target.exists() {
        return Err(CoreError::Platform(format!(
            "role directory exists while restoring quarantine: {}",
            target.display()
        )));
    }
    fs::rename(&source, &target).map_err(|error| io_error(&source, error))
}

pub fn discard_quarantine(user_data_dir: &Path, operation_id: &str) -> CoreResult<()> {
    validate_operation_id(operation_id)?;
    remove_with_retry(&quarantine_directory(user_data_dir, operation_id))
}

pub(crate) fn recover_deferred_clear_rollback(
    user_data_dir: &Path,
    role_id: &str,
    operation_id: &str,
) -> CoreResult<()> {
    validate_role_id(role_id)?;
    validate_operation_id(operation_id)?;
    let source = user_data_dir.join("roles").join(role_id);
    let quarantine = quarantine_directory(user_data_dir, operation_id);
    let source_is_original_directory = match fs::symlink_metadata(&source) {
        Ok(metadata) => metadata.is_dir() && !metadata.file_type().is_symlink(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(io_error(&source, error)),
    };
    let quarantine_exists = match fs::symlink_metadata(&quarantine) {
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(io_error(&quarantine, error)),
    };
    if source_is_original_directory && !quarantine_exists {
        return Ok(());
    }
    Err(CoreError::Migration(format!(
        "deferred role browser-data clear has an ambiguous disk topology: sourceOriginal={source_is_original_directory}, quarantineExists={quarantine_exists}"
    )))
}

pub(crate) fn browser_directory(user_data_dir: &Path, role_id: &str) -> PathBuf {
    user_data_dir.join("roles").join(role_id).join("browser")
}

const QUARANTINE_DIRECTORY: &str = ".quarantine";

fn quarantine_directory(user_data_dir: &Path, operation_id: &str) -> PathBuf {
    user_data_dir
        .join("roles")
        .join(QUARANTINE_DIRECTORY)
        .join(operation_id)
}

fn remove_with_retry(path: &Path) -> CoreResult<()> {
    for attempt in 0..=REMOVE_RETRIES {
        match fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) if attempt < REMOVE_RETRIES => {
                let _ = error;
                thread::sleep(REMOVE_RETRY_DELAY);
            }
            Err(error) => return Err(io_error(path, error)),
        }
    }
    Ok(())
}

/// Windows device names are resolved before the filesystem, so a path segment
/// matching one of these (with or without an extension) never names a file.
const WINDOWS_RESERVED_STEMS: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// The single gate in front of every `user_data_dir/roles/<role_id>/...` path.
///
/// Every in-process producer emits a UUID, so this is a defence-in-depth
/// boundary rather than a parser for arbitrary input. It is written as a
/// security boundary and it is the only one, so it rejects the cases that are
/// silently destructive on a real filesystem rather than only the obvious
/// traversal forms:
///
/// - `:` is the NTFS alternate-data-stream separator, so `r1:x` resolves to a
///   stream of `r1` rather than to its own directory.
/// - Windows strips a trailing `.` or space, which would map two distinct role
///   ids onto one directory: deleting one role would destroy the other's data.
/// - Windows device stems are resolved ahead of the filesystem.
/// - An unbounded id overruns `MAX_PATH` once Chromium's own nesting is added
///   under `roles/<id>/browser/chromium`.
fn validate_role_id(role_id: &str) -> CoreResult<()> {
    let reserved_stem = role_id
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    if role_id.is_empty()
        || role_id.len() > 128
        || role_id == "."
        || role_id == ".."
        || role_id.ends_with(['.', ' '])
        || role_id.starts_with(' ')
        || role_id.contains('/')
        || role_id.contains('\\')
        || role_id.contains(':')
        || role_id.chars().any(|character| character <= '\u{1f}')
        || WINDOWS_RESERVED_STEMS.contains(&reserved_stem.as_str())
        // `roles/.quarantine` holds every pending deferred clear; a role with
        // that id would delete them on removal. The macOS and Windows default
        // filesystems fold case, so the comparison does too.
        || role_id.eq_ignore_ascii_case(QUARANTINE_DIRECTORY)
    {
        Err(CoreError::InvalidInput("Role id is invalid.".to_owned()))
    } else {
        Ok(())
    }
}

fn validate_operation_id(operation_id: &str) -> CoreResult<()> {
    if operation_id.len() > 128
        || operation_id.is_empty()
        || !operation_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        Err(CoreError::InvalidInput(
            "Operation id is invalid.".to_owned(),
        ))
    } else {
        Ok(())
    }
}

fn io_error(path: &Path, error: std::io::Error) -> CoreError {
    CoreError::Platform(format!("{}: {error}", path.display()))
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn rejects_role_ids_that_are_destructive_on_a_real_filesystem() {
        let directory = tempdir().unwrap();
        for role_id in [
            "",
            ".",
            "..",
            "../escape",
            "role/child",
            "role\\child",
            // NTFS alternate data stream of `role`, not its own directory.
            "role:stream",
            // Windows strips these, collapsing two roles onto one directory.
            "role.",
            "role ",
            // Device names resolve ahead of the filesystem.
            "CON",
            "nul.txt",
            "Com9",
            "\u{1}control",
            &"r".repeat(129),
            // The shared deferred-clear quarantine root, in any case.
            ".quarantine",
            ".QUARANTINE",
        ] {
            assert!(
                ensure(directory.path(), role_id).is_err(),
                "expected {role_id:?} to be rejected"
            );
        }
        // A trailing-dot id must not collide with the plain id's directory.
        ensure(directory.path(), "role-1").unwrap();
        assert!(ensure(directory.path(), "role-1.").is_err());
        assert!(uuid::Uuid::new_v4().to_string().len() <= 128);
        ensure(directory.path(), &uuid::Uuid::new_v4().to_string()).unwrap();
    }

    #[test]
    fn ensures_resets_and_removes_isolated_role_directories() {
        let directory = tempdir().unwrap();
        let paths = ensure(directory.path(), "role-1").unwrap();
        let browser = Path::new(&paths.browser_user_data_dir);
        let system = Path::new(&paths.system_browser_data_dir);
        let webview2 = Path::new(&paths.webview2_user_data_dir);
        let chromium = Path::new(&paths.chromium_user_data_dir);
        assert_eq!(
            chromium,
            directory
                .path()
                .join("roles")
                .join("role-1")
                .join("browser")
                .join("chromium")
        );
        assert_eq!(
            serde_json::to_value(&paths).unwrap()["chromiumUserDataDir"],
            paths.chromium_user_data_dir
        );
        assert_eq!(paths.webkit_data_store_key, "role:role-1:wkwebview");
        assert_eq!(
            paths.webkit_data_store_identifier,
            webkit_data_store_identifier("role-1")
        );
        assert_eq!(
            paths.webkit_data_store_identifier,
            super::paths(directory.path(), "role-1")
                .unwrap()
                .webkit_data_store_identifier
        );
        assert_ne!(
            paths.webkit_data_store_identifier,
            webkit_data_store_identifier("role-2")
        );
        assert!(system.is_dir());
        assert!(webview2.is_dir());
        assert!(chromium.is_dir());
        fs::write(browser.join("session"), b"state").unwrap();
        fs::write(system.join("locator.json"), b"{}").unwrap();
        fs::write(webview2.join("cookie-store"), b"state").unwrap();
        fs::write(chromium.join("Cookies"), b"state").unwrap();

        let reset_paths = reset(directory.path(), "role-1").unwrap();
        assert!(browser.is_dir());
        assert!(!browser.join("session").exists());
        assert!(Path::new(&reset_paths.system_browser_data_dir).is_dir());
        assert!(Path::new(&reset_paths.webview2_user_data_dir).is_dir());
        assert!(Path::new(&reset_paths.chromium_user_data_dir).is_dir());
        assert!(!system.join("locator.json").exists());
        assert!(!webview2.join("cookie-store").exists());
        assert!(!chromium.join("Cookies").exists());

        remove(directory.path(), "role-1").unwrap();
        assert!(!directory.path().join("roles/role-1").exists());
    }

    #[test]
    fn rejects_role_id_path_traversal() {
        let directory = tempdir().unwrap();
        for role_id in ["", ".", "..", "../escape", "nested/role", "nested\\role"] {
            assert!(paths(directory.path(), role_id).is_err());
        }
    }

    #[test]
    fn quarantines_restores_and_discards_role_directories() {
        let directory = tempdir().unwrap();
        let browser = PathBuf::from(
            ensure(directory.path(), "role-1")
                .unwrap()
                .browser_user_data_dir,
        );
        let chromium = browser.join("chromium");
        fs::write(browser.join("session"), b"state").unwrap();
        fs::write(chromium.join("Cookies"), b"state").unwrap();

        assert!(quarantine(directory.path(), "role-1", "operation-1").unwrap());
        assert!(!directory.path().join("roles/role-1").exists());
        restore_quarantine(directory.path(), "role-1", "operation-1").unwrap();
        assert!(browser.join("session").exists());
        assert!(chromium.join("Cookies").exists());

        quarantine(directory.path(), "role-1", "operation-2").unwrap();
        discard_quarantine(directory.path(), "operation-2").unwrap();
        assert!(!directory.path().join("roles/role-1").exists());
    }

    #[cfg(windows)]
    #[test]
    fn delete_quarantine_defers_an_exact_windows_file_lock() {
        use std::os::windows::fs::OpenOptionsExt;

        let directory = tempdir().unwrap();
        let browser = PathBuf::from(
            ensure(directory.path(), "role-1")
                .unwrap()
                .browser_user_data_dir,
        );
        let locked_path = browser.join("locked-session");
        fs::write(&locked_path, b"locked").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .open(&locked_path)
            .unwrap();

        assert_eq!(
            quarantine_for_delete(directory.path(), "role-1", "operation-locked").unwrap(),
            DeleteQuarantineOutcome::DeferredByWindowsLock
        );
        assert!(directory.path().join("roles/role-1").exists());
        drop(lock);
    }

    #[test]
    fn retirement_removes_only_exact_local_storage_replay_files_and_is_idempotent() {
        let directory = tempdir().unwrap();
        let paths = ensure(directory.path(), "role-1").unwrap();
        let system = Path::new(&paths.system_browser_data_dir);
        let webview2 = Path::new(&paths.webview2_user_data_dir);
        let chromium = Path::new(&paths.chromium_user_data_dir);
        fs::write(system.join("local-storage-sync-v1.enc"), b"v1").unwrap();
        fs::write(system.join("local-storage-sync-v2.enc"), b"v2").unwrap();
        fs::write(system.join("local-storage-checkpoint.enc"), b"checkpoint").unwrap();
        fs::write(system.join("local-storage-sync-v3.enc"), b"keep").unwrap();
        fs::write(system.join("cookie-checkpoint.enc"), b"keep").unwrap();
        fs::write(system.join("cookies.enc"), b"keep").unwrap();
        fs::write(webview2.join("Local Storage"), b"keep").unwrap();
        fs::write(chromium.join("local-storage-sync-v2.enc"), b"keep").unwrap();
        fs::write(
            Path::new(&paths.browser_user_data_dir).join("unrelated"),
            b"keep",
        )
        .unwrap();

        assert!(retire_local_storage_replay_artifacts(directory.path()).is_empty());
        assert!(!system.join("local-storage-sync-v1.enc").exists());
        assert!(!system.join("local-storage-sync-v2.enc").exists());
        assert!(!system.join("local-storage-checkpoint.enc").exists());
        assert!(system.join("local-storage-sync-v3.enc").exists());
        assert!(system.join("cookie-checkpoint.enc").exists());
        assert!(system.join("cookies.enc").exists());
        assert!(webview2.join("Local Storage").exists());
        assert!(chromium.join("local-storage-sync-v2.enc").exists());
        assert!(
            Path::new(&paths.browser_user_data_dir)
                .join("unrelated")
                .exists()
        );
        assert!(retire_local_storage_replay_artifacts(directory.path()).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn retirement_retries_a_windows_locked_cache_on_the_next_run() {
        use std::os::windows::fs::OpenOptionsExt;

        let directory = tempdir().unwrap();
        let paths = ensure(directory.path(), "role-1").unwrap();
        let cache = Path::new(&paths.system_browser_data_dir).join("local-storage-sync-v2.enc");
        fs::write(&cache, b"locked").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .open(&cache)
            .unwrap();

        assert!(!retire_local_storage_replay_artifacts(directory.path()).is_empty());
        assert!(cache.exists());
        drop(lock);
        assert!(retire_local_storage_replay_artifacts(directory.path()).is_empty());
        assert!(!cache.exists());
    }
}
