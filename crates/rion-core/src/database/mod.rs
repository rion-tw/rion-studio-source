use std::thread::JoinHandle;

mod backup_catalog;
mod bootstrap;
mod logs;
mod portable_recovery;
mod state;

pub(crate) const RETIRED_DATA_MARKERS: &[&str] = &[
    "games.json",
    "roles.json",
    "profiles.json",
    "launch-workspaces.json",
    "macros.json",
    "game-browser-settings.json",
    "macro-settings.json",
    "runtime-window-preferences.json",
    "legal-acceptance.json",
    "game-compatibility.json",
    "background-activity-migration.json",
    "portable-import-transaction.json",
];

pub use backup_catalog::{list_backups, prune_backups, read_backup_snapshot};
pub use bootstrap::{
    DatabasePaths, bootstrap_databases, create_online_startup_backup, preflight_supported_data,
};
pub use logs::LogDatabaseWorker;
pub use state::StateDatabaseWorker;
pub(crate) use state::{
    DELETION_UNDO_WINDOW_LIMIT, DeletionUndoRecord, OperationJournalRecord,
    ROLE_DELETE_JOURNAL_KIND, SCHEMA_VERSION, StateMutation,
};

/// Applies the shared connection policy: `runtime` connections use WAL, while
/// bootstrap connections keep a single-file rollback journal until installed.
///
/// Unit tests open throwaway databases and never simulate power loss, so they
/// skip the per-commit fsync that otherwise dominates the suite on hosted runners.
fn configure_connection(connection: &rusqlite::Connection, runtime: bool) -> rusqlite::Result<()> {
    if cfg!(test) {
        connection.execute_batch("PRAGMA synchronous=OFF;")?;
    }
    connection.execute_batch(if runtime {
        "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;"
    } else {
        "PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE;"
    })?;
    if cfg!(test) {
        return Ok(());
    }
    connection.execute_batch(if runtime {
        "PRAGMA synchronous=NORMAL;"
    } else {
        "PRAGMA synchronous=FULL;"
    })
}

fn join_worker_if_finished(join: &mut Option<JoinHandle<()>>) {
    let Some(worker) = join.take() else {
        return;
    };
    if worker.is_finished() {
        let _ = worker.join();
    }
}

#[cfg(test)]
mod worker_tests {
    use std::{sync::mpsc, thread};

    use super::join_worker_if_finished;

    #[test]
    fn unfinished_worker_is_detached_instead_of_joined() {
        let (release, wait) = mpsc::channel();
        let mut worker = Some(thread::spawn(move || {
            let _ = wait.recv();
        }));

        join_worker_if_finished(&mut worker);

        assert!(worker.is_none());
        release.send(()).unwrap();
    }
}
