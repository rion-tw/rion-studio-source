//! Lists, prunes, and reads the online backups that `bootstrap` creates.

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use chrono::{DateTime, Duration as ChronoDuration, NaiveDateTime, Utc};
use rusqlite::Connection;
use serde_json::Value;
use uuid::Uuid;

use super::{
    bootstrap::{LOG_DATABASE_FILENAME, STATE_DATABASE_FILENAME},
    state,
};
use crate::{
    error::{CoreError, CoreResult},
    model::DataBackupRecord,
};

pub(super) const BACKUP_DIRECTORY: &str = "shell-migration-backups";
const MANIFEST_FILENAME: &str = "manifest.json";
const PREVIEW_PREFIX: &str = ".preview-";
const TIMESTAMP_FORMAT: &str = "%Y%m%dT%H%M%SZ";
const TIMESTAMP_LENGTH: usize = 16;
const UUID_LENGTH: usize = 36;

/// The newest backups that always survive, whatever their age.
const RETAINED_RECENT_BACKUPS: usize = 10;
/// Older days keep their newest backup for this long.
const RETAINED_DAILY_BACKUP_DAYS: i64 = 14;

/// One process owns the profile, so an in-process guard is enough to keep a
/// half-written backup out of a concurrent prune.
static BACKUP_DIRECTORY_GUARD: Mutex<()> = Mutex::new(());

pub(super) fn lock_backup_directory() -> CoreResult<MutexGuard<'static, ()>> {
    BACKUP_DIRECTORY_GUARD
        .lock()
        .map_err(|_| CoreError::Internal("backup directory lock poisoned".to_owned()))
}

pub(super) fn backup_directory_name(created_at: DateTime<Utc>, label: &str) -> String {
    format!(
        "{}-{label}-{}",
        created_at.format(TIMESTAMP_FORMAT),
        Uuid::new_v4()
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct BackupDirectoryName {
    created_at: DateTime<Utc>,
    label: String,
}

/// Accepts only names that `backup_directory_name` can produce. Anything else in
/// the directory belongs to someone else and is never listed, read, or deleted.
fn parse_backup_directory_name(name: &str) -> Option<BackupDirectoryName> {
    if !name.is_ascii() || name.len() < TIMESTAMP_LENGTH + UUID_LENGTH + 3 {
        return None;
    }
    let (timestamp, rest) = name.split_at(TIMESTAMP_LENGTH);
    let (label, uuid) = rest.split_at(rest.len() - UUID_LENGTH);
    let label = label.strip_prefix('-')?.strip_suffix('-')?;
    if label.is_empty()
        || !label
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return None;
    }
    Uuid::parse_str(uuid).ok()?;
    let created_at = NaiveDateTime::parse_from_str(timestamp, TIMESTAMP_FORMAT)
        .ok()?
        .and_utc();
    Some(BackupDirectoryName {
        created_at,
        label: label.to_owned(),
    })
}

struct BackupEntry {
    id: String,
    name: BackupDirectoryName,
    path: PathBuf,
    size_bytes: u64,
    has_manifest: bool,
    has_state: bool,
}

/// Returns recognized backups, newest first. A directory holding any file that
/// this application does not write is skipped entirely.
fn read_entries(root: &Path) -> CoreResult<Vec<BackupEntry>> {
    let directory = match fs::read_dir(root) {
        Ok(directory) => directory,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(backup_io(error)),
    };
    let mut entries = Vec::new();
    for entry in directory {
        let entry = entry.map_err(backup_io)?;
        let Ok(id) = entry.file_name().into_string() else {
            continue;
        };
        let Some(name) = parse_backup_directory_name(&id) else {
            continue;
        };
        if !entry.file_type().map_err(backup_io)?.is_dir() {
            continue;
        }
        let path = entry.path();
        let Some((size_bytes, files)) = read_known_files(&path)? else {
            continue;
        };
        entries.push(BackupEntry {
            has_manifest: files.contains(MANIFEST_FILENAME),
            has_state: files.contains(STATE_DATABASE_FILENAME),
            id,
            name,
            path,
            size_bytes,
        });
    }
    entries.sort_by(|left, right| {
        right
            .name
            .created_at
            .cmp(&left.name.created_at)
            .then_with(|| right.id.cmp(&left.id))
    });
    Ok(entries)
}

fn read_known_files(path: &Path) -> CoreResult<Option<(u64, HashSet<String>)>> {
    let mut size_bytes = 0_u64;
    let mut files = HashSet::new();
    for file in fs::read_dir(path).map_err(backup_io)? {
        let file = file.map_err(backup_io)?;
        let Ok(name) = file.file_name().into_string() else {
            return Ok(None);
        };
        // An interrupted backup can leave SQLite's own sidecar beside a copy.
        let database = name
            .strip_suffix("-journal")
            .or_else(|| name.strip_suffix("-wal"))
            .or_else(|| name.strip_suffix("-shm"))
            .unwrap_or(&name);
        let metadata = file.metadata().map_err(backup_io)?;
        if !metadata.is_file()
            || !(matches!(database, STATE_DATABASE_FILENAME | LOG_DATABASE_FILENAME)
                || name == MANIFEST_FILENAME)
        {
            return Ok(None);
        }
        size_bytes = size_bytes.saturating_add(metadata.len());
        files.insert(name);
    }
    Ok(Some((size_bytes, files)))
}

/// Chooses what survives: the newest backups, the newest of each recent day, and
/// the newest of every label so the last pre-migration copy is never lost.
fn retained_backup_ids(entries: &[BackupEntry], now: DateTime<Utc>) -> HashSet<String> {
    let complete = || entries.iter().filter(|entry| entry.has_manifest);
    let mut retained = complete()
        .take(RETAINED_RECENT_BACKUPS)
        .map(|entry| entry.id.clone())
        .collect::<HashSet<_>>();
    let oldest_daily = now - ChronoDuration::days(RETAINED_DAILY_BACKUP_DAYS);
    let mut days = HashSet::new();
    let mut labels = HashSet::new();
    for entry in complete() {
        let is_new_day = days.insert(entry.name.created_at.date_naive());
        let is_new_label = labels.insert(entry.name.label.as_str());
        if is_new_label || (is_new_day && entry.name.created_at >= oldest_daily) {
            retained.insert(entry.id.clone());
        }
    }
    retained
}

/// Deletes backups outside the retention set and returns how many were removed.
/// One undeletable directory does not keep the others from being pruned.
pub fn prune_backups(user_data_dir: &Path) -> CoreResult<usize> {
    prune_backups_at(user_data_dir, Utc::now())
}

fn prune_backups_at(user_data_dir: &Path, now: DateTime<Utc>) -> CoreResult<usize> {
    let _guard = lock_backup_directory()?;
    let root = user_data_dir.join(BACKUP_DIRECTORY);
    remove_stale_previews(&root);
    let entries = read_entries(&root)?;
    let retained = retained_backup_ids(&entries, now);
    let mut removed = 0;
    let mut failure = None;
    for entry in entries.iter().filter(|entry| !retained.contains(&entry.id)) {
        match remove_backup(&entry.path) {
            Ok(()) => removed += 1,
            Err(error) => failure = Some(error),
        }
    }
    failure.map_or(Ok(removed), Err)
}

/// The manifest goes first, so an interrupted removal leaves a directory that is
/// no longer offered for restore and is finished by the next prune.
fn remove_backup(path: &Path) -> CoreResult<()> {
    set_writable(path)?;
    let manifest = path.join(MANIFEST_FILENAME);
    if manifest.exists() {
        set_writable(&manifest)?;
        fs::remove_file(&manifest).map_err(backup_io)?;
    }
    for file in fs::read_dir(path).map_err(backup_io)? {
        let file = file.map_err(backup_io)?.path();
        set_writable(&file)?;
        fs::remove_file(file).map_err(backup_io)?;
    }
    fs::remove_dir(path).map_err(backup_io)
}

fn remove_stale_previews(root: &Path) {
    let Ok(directory) = fs::read_dir(root) else {
        return;
    };
    for entry in directory.flatten() {
        if entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with(PREVIEW_PREFIX))
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[cfg(unix)]
fn set_writable(path: &Path) -> CoreResult<()> {
    use std::os::unix::fs::PermissionsExt;

    let metadata = fs::symlink_metadata(path).map_err(backup_io)?;
    if metadata.file_type().is_symlink() {
        return Ok(());
    }
    let mode = if metadata.is_dir() { 0o700 } else { 0o600 };
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).map_err(backup_io)
}

// Clearing the Windows read-only attribute grants no one new access.
#[cfg(not(unix))]
#[allow(clippy::permissions_set_readonly_false)]
fn set_writable(path: &Path) -> CoreResult<()> {
    let mut permissions = fs::symlink_metadata(path).map_err(backup_io)?.permissions();
    permissions.set_readonly(false);
    fs::set_permissions(path, permissions).map_err(backup_io)
}

/// Lists only complete backups that still hold a state database.
pub fn list_backups(user_data_dir: &Path) -> CoreResult<Vec<DataBackupRecord>> {
    let _guard = lock_backup_directory()?;
    Ok(read_entries(&user_data_dir.join(BACKUP_DIRECTORY))?
        .into_iter()
        .filter(|entry| entry.has_manifest && entry.has_state)
        .map(|entry| {
            let app_version = fs::read(entry.path.join(MANIFEST_FILENAME))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
                .and_then(|manifest| manifest.get("appVersion")?.as_str().map(str::to_owned))
                .unwrap_or_default();
            DataBackupRecord {
                app_version,
                created_at: entry.name.created_at.to_rfc3339(),
                id: entry.id,
                label: entry.name.label,
                size_bytes: entry.size_bytes,
            }
        })
        .collect())
}

/// Reads a backup through a private writable copy. The stored files stay
/// untouched even when the copy needs a schema migration first.
pub fn read_backup_snapshot(user_data_dir: &Path, id: &str) -> CoreResult<Value> {
    let _guard = lock_backup_directory()?;
    let root = user_data_dir.join(BACKUP_DIRECTORY);
    let source = parse_backup_directory_name(id)
        .map(|_| root.join(id).join(STATE_DATABASE_FILENAME))
        .filter(|path| path.is_file())
        .ok_or_else(|| CoreError::Domain {
            code: "DATA_BACKUP_NOT_FOUND",
            message: "The backup no longer exists.".to_owned(),
        })?;
    let copy = root.join(format!("{PREVIEW_PREFIX}{}.sqlite3", Uuid::new_v4()));
    let result = (|| {
        fs::copy(&source, &copy).map_err(backup_io)?;
        set_writable(&copy)?;
        let connection =
            Connection::open(&copy).map_err(|error| CoreError::StateDatabase(error.to_string()))?;
        state::create_schema(&connection, false)?;
        state::read_snapshot(&connection)
    })();
    remove_stale_previews(&root);
    result
}

fn backup_io(error: std::io::Error) -> CoreError {
    CoreError::Migration(format!("backup directory operation failed: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_backup(root: &Path, created_at: &str, label: &str) -> String {
        let name = format!("{created_at}-{label}-{}", Uuid::new_v4());
        let path = root.join(&name);
        fs::create_dir_all(&path).unwrap();
        for file in [
            STATE_DATABASE_FILENAME,
            LOG_DATABASE_FILENAME,
            MANIFEST_FILENAME,
        ] {
            fs::write(path.join(file), b"{}").unwrap();
            super::super::bootstrap::set_read_only(&path.join(file)).unwrap();
        }
        super::super::bootstrap::set_read_only(&path).unwrap();
        name
    }

    fn directory_names(root: &Path) -> HashSet<String> {
        fs::read_dir(root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    }

    fn at(value: &str) -> DateTime<Utc> {
        NaiveDateTime::parse_from_str(value, TIMESTAMP_FORMAT)
            .unwrap()
            .and_utc()
    }

    #[test]
    fn only_application_backup_names_are_recognized() {
        let uuid = Uuid::new_v4();
        let parsed =
            parse_backup_directory_name(&format!("20261212T140002Z-tauri-stable-{uuid}")).unwrap();
        assert_eq!(parsed.label, "tauri-stable");
        assert_eq!(parsed.created_at, at("20261212T140002Z"));
        for name in [
            "my-own-copy".to_owned(),
            format!("20261212T140002Z-{uuid}"),
            format!("20261212T140002Z--{uuid}"),
            format!("20261312T140002Z-manual-{uuid}"),
            "20261212T140002Z-manual-not-a-uuid-not-a-uuid-not-a-uuid-not".to_owned(),
            format!("20261212T140002Z-../../x-{uuid}"),
        ] {
            assert_eq!(parse_backup_directory_name(&name), None, "{name}");
        }
    }

    #[test]
    fn prune_keeps_recent_daily_and_newest_per_label_backups() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join(BACKUP_DIRECTORY);
        let now = at("20261225T120000Z");
        let recent = (0..12)
            .map(|minute| write_backup(&root, &format!("20261225T10{minute:02}00Z"), "electron"))
            .collect::<Vec<_>>();
        let daily_newest = write_backup(&root, "20261220T090000Z", "electron");
        let daily_older = write_backup(&root, "20261220T080000Z", "electron");
        let expired = write_backup(&root, "20261201T080000Z", "electron");
        let newest_stable = write_backup(&root, "20260801T080000Z", "tauri-stable");
        let older_stable = write_backup(&root, "20260731T080000Z", "tauri-stable");

        assert_eq!(prune_backups_at(directory.path(), now).unwrap(), 5);

        let remaining = directory_names(&root);
        assert!(recent[2..].iter().all(|id| remaining.contains(id)));
        assert!(!remaining.contains(&recent[0]) && !remaining.contains(&recent[1]));
        assert!(remaining.contains(&daily_newest));
        assert!(!remaining.contains(&daily_older));
        assert!(!remaining.contains(&expired));
        assert!(remaining.contains(&newest_stable));
        assert!(!remaining.contains(&older_stable));
        assert_eq!(prune_backups_at(directory.path(), now).unwrap(), 0);
    }

    #[test]
    fn prune_never_touches_directories_it_does_not_own() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join(BACKUP_DIRECTORY);
        for minute in 0..11 {
            write_backup(&root, &format!("20261225T10{minute:02}00Z"), "electron");
        }
        fs::create_dir_all(root.join("my-own-copy")).unwrap();
        let annotated = format!("20250101T000000Z-electron-{}", Uuid::new_v4());
        fs::create_dir_all(root.join(&annotated)).unwrap();
        fs::write(root.join(&annotated).join("notes.txt"), b"keep").unwrap();

        assert_eq!(
            prune_backups_at(directory.path(), at("20261225T120000Z")).unwrap(),
            1
        );

        let remaining = directory_names(&root);
        assert!(remaining.contains("my-own-copy"));
        assert!(remaining.contains(&annotated));
    }

    #[test]
    fn interrupted_backups_are_hidden_and_then_pruned() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join(BACKUP_DIRECTORY);
        let partial = format!("20261225T100000Z-electron-{}", Uuid::new_v4());
        fs::create_dir_all(root.join(&partial)).unwrap();
        fs::write(root.join(&partial).join(STATE_DATABASE_FILENAME), b"").unwrap();

        assert!(list_backups(directory.path()).unwrap().is_empty());
        assert_eq!(
            prune_backups_at(directory.path(), at("20261225T120000Z")).unwrap(),
            1
        );
        assert!(directory_names(&root).is_empty());
    }

    #[test]
    fn missing_backup_directory_is_empty() {
        let directory = tempfile::tempdir().unwrap();
        assert!(list_backups(directory.path()).unwrap().is_empty());
        assert_eq!(prune_backups(directory.path()).unwrap(), 0);
        assert_eq!(
            read_backup_snapshot(directory.path(), "../../etc")
                .unwrap_err()
                .code(),
            "DATA_BACKUP_NOT_FOUND"
        );
    }
}
