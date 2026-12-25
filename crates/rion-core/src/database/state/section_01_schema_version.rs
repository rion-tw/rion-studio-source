use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    thread::{self, JoinHandle},
    time::Duration,
};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use crossbeam_channel::{Receiver, RecvTimeoutError, SendTimeoutError, Sender, bounded};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::database::{join_worker_if_finished, portable_recovery};
use crate::domain::{
    assign_role_game_ids, clear_macro_role, clear_workspace_role, create_game, create_game_window,
    create_macro, create_role, create_workspace, default_game_browser_settings,
    default_macro_settings, default_quick_access_preferences, default_runtime_window_preferences,
    delete_game, delete_game_window, delete_macro, delete_macros, delete_workspace,
    macro_shortcut_source_role_ids, normalize_game_browser_settings, normalize_macro_settings,
    prune_game_window_sources, reorder_game_windows, reorder_roles, reorder_workspaces, reset_builtin_game,
    save_runtime_game_window, update_game, update_game_window, update_macro, update_role,
    update_workspace, validate_game_window_collection, MAX_SAVED_GAME_WINDOW_TABS,
};
use crate::error::{CoreError, CoreResult};
use crate::macro_graph::validate_macro_graph;
use crate::model::{
    GameBrowserSettingsRecord, GameCreateInputRecord, GameUpdateInputRecord,
    GameWindowCreateInputRecord, GameWindowDisplayRemapRecord,
    GameWindowRuntimeSnapshotCommitInputRecord, GameWindowSaveRuntimeInputRecord,
    GameWindowUpdateInputRecord, LogLevel, MacroCreateInputRecord,
    MacroDefinition, MacroRuntimeSettings, MacroSettingsRecord,
    MacroUpdateInputRecord, QuickAccessItemRefRecord, QuickAccessPreferencesRecord,
    RoleCreateInputRecord, RoleGameAssignmentRecord, RoleUpdateInputRecord,
    RuntimeWindowPreferencesRecord, StateCollection, StateGameRecord, StateGameWindowRecord,
    StateLaunchWorkspaceRecord, StateMacroRecord, StateRoleRecord, WorkspaceCreateInputRecord,
    WorkspaceUpdateInputRecord,
};
use crate::session_migration::{
    RoleSessionMigrationImportBeginInput, RoleSessionMigrationRecord,
    RoleSessionMigrationStartInput, RoleSessionMigrationTransitionInput,
    V23ChromeProfileImportReadyEvidence, V23RoleExplicitResetEvidence,
    V23RoleInitializationEvidence,
};

pub(crate) const SCHEMA_VERSION: u32 = 32;
const WORKER_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
// A WAL checkpoint can exceed three seconds under concurrent Windows load.
// Preserve an indeterminate terminal, with the same bound as the log worker.
const WORKER_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(10);
const WORKER_START_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub(crate) struct OperationJournalRecord {
    pub id: String,
    pub kind: String,
    pub phase: String,
    pub payload: Value,
}

enum Request {
    Snapshot(Sender<CoreResult<Value>>),
    ReadCollection(String, Sender<CoreResult<Value>>),
    ReadRecord {
        collection: String,
        id: String,
        response: Sender<CoreResult<Option<Value>>>,
    },
    ReadScalar(String, Sender<CoreResult<Option<Value>>>),
    ReplaceScalar(String, Value, Sender<CoreResult<u64>>),
    ReplaceSnapshot(Value, Sender<CoreResult<(u64, bool)>>),
    DomainMutation(Box<StateMutation>, Sender<CoreResult<Value>>),
    Metadata(Sender<CoreResult<Value>>),
    MacroConfiguration(Sender<CoreResult<(Vec<MacroDefinition>, MacroRuntimeSettings)>>),
    OverlayConfiguration(Sender<CoreResult<(Vec<MacroDefinition>, GameBrowserSettingsRecord)>>),
    RecoverPortableImport(PathBuf, Sender<CoreResult<bool>>),
    OperationJournals(Sender<CoreResult<Vec<OperationJournalRecord>>>),
    OperationJournalPut(OperationJournalRecord, Sender<CoreResult<()>>),
    OperationJournalDelete(String, Sender<CoreResult<()>>),
    ChromeProfileImportJournalTransition(
        crate::chrome_profile_import_contract::ChromeProfileImportJournalTransitionInput,
        Sender<CoreResult<OperationJournalRecord>>,
    ),
    RoleSessionMigrationRead(
        String,
        Sender<CoreResult<Option<RoleSessionMigrationRecord>>>,
    ),
    RoleSessionMigrationList(Sender<CoreResult<Vec<RoleSessionMigrationRecord>>>),
    RoleSessionMigrationsPrepareV22(
        crate::RoleSessionMigrationPlatform,
        Sender<CoreResult<Vec<RoleSessionMigrationRecord>>>,
    ),
    RoleSessionMigrationStart(
        RoleSessionMigrationStartInput,
        Sender<CoreResult<RoleSessionMigrationRecord>>,
    ),
    RoleSessionRecoveryAdmit(
        Box<crate::session_recovery::commit::Admission>,
        Sender<CoreResult<RoleSessionMigrationRecord>>,
    ),
    RoleSessionMigrationImportBegin(
        crate::RoleSessionMigrationPlatform,
        u32,
        RoleSessionMigrationImportBeginInput,
        Sender<CoreResult<RoleSessionMigrationRecord>>,
    ),
    RoleSessionMigrationTransition(
        crate::session_migration::TransitionAuthority,
        RoleSessionMigrationTransitionInput,
        Sender<CoreResult<RoleSessionMigrationRecord>>,
    ),
    Shutdown(Sender<CoreResult<()>>),
}

pub(crate) enum StateMutation {
    GameCreate(GameCreateInputRecord),
    GameUpdate {
        id: String,
        input: GameUpdateInputRecord,
    },
    GameResetBuiltin {
        id: String,
    },
    GameDelete {
        id: String,
    },
    GamesDelete {
        ids: Vec<String>,
    },
    RoleCreate(RoleCreateInputRecord),
    RoleCreateWithId {
        id: String,
        input: RoleCreateInputRecord,
    },
    RoleCreateWithV23Ready {
        id: String,
        input: RoleCreateInputRecord,
        initialization: V23RoleInitializationEvidence,
    },
    ChromeProfileImportMetadataCommit {
        id: String,
        input: RoleCreateInputRecord,
        create_role: bool,
        ready: V23ChromeProfileImportReadyEvidence,
        operation_id: String,
        expected_journal_revision: u64,
    },
    ChromeProfileImportMetadataRollback {
        role_id: String,
        transaction_id: String,
        operation_id: String,
        expected_journal_revision: u64,
    },
    RoleUpdate {
        id: String,
        input: RoleUpdateInputRecord,
    },
    RoleReorder {
        ordered_ids: Vec<String>,
    },
    RoleDelete {
        id: String,
        operation_id: Option<String>,
    },
    RolesDelete {
        ids: Vec<String>,
        operation_ids: HashMap<String, String>,
    },
    RoleBrowserDataReset {
        id: String,
        operation_id: String,
        expected_platform: crate::RoleSessionMigrationPlatform,
        v23_explicit_reset: Option<V23RoleExplicitResetEvidence>,
    },
    RoleAssignGameIds(Vec<RoleGameAssignmentRecord>),
    WorkspaceCreate(WorkspaceCreateInputRecord),
    WorkspaceUpdate {
        id: String,
        input: WorkspaceUpdateInputRecord,
    },
    WorkspaceReorder {
        ordered_ids: Vec<String>,
    },
    WorkspaceDelete {
        id: String,
    },
    WorkspacesDelete {
        ids: Vec<String>,
    },
    WorkspaceClearRole {
        role_id: String,
    },
    WorkspaceSetRoleBrowserZoom {
        workspace_id: String,
        role_id: String,
        browser_zoom_percent: f64,
    },
    WorkspaceWebNavigationCommit {
        workspace_id: String,
        slot_id: String,
        window_id: String,
        tab_id: String,
        last_url: Option<String>,
    },
    GameWindowCreate(GameWindowCreateInputRecord),
    GameWindowSaveRuntime(GameWindowSaveRuntimeInputRecord),
    GameWindowUpdate {
        id: String,
        input: GameWindowUpdateInputRecord,
    },
    GameWindowRuntimeSnapshotBatch {
        inputs: Vec<GameWindowRuntimeSnapshotCommitInputRecord>,
        /// Every tab open in any window. When present, saved tabs outside it are
        /// closed rather than moved, so they stay in their saved window.
        live_tab_ids: Option<std::collections::HashSet<String>>,
    },
    GameWindowsDisplayRemap {
        updates: Vec<GameWindowDisplayRemapRecord>,
    },
    GameWindowReorder {
        ordered_ids: Vec<String>,
    },
    GameWindowDelete {
        id: String,
    },
    MacroCreate(MacroCreateInputRecord),
    MacroUpdate {
        id: String,
        input: MacroUpdateInputRecord,
    },
    MacroDelete {
        id: String,
    },
    MacrosDelete {
        ids: Vec<String>,
    },
    MacrosClearRole {
        role_id: String,
    },
    QuickAccessPinSet {
        item: QuickAccessItemRefRecord,
        pinned: bool,
    },
    QuickAccessRecentRecord {
        item: QuickAccessItemRefRecord,
    },
    QuickAccessRecentClear,
    DeletionUndo {
        record: Box<DeletionUndoRecord>,
        initializations: Vec<V23RoleInitializationEvidence>,
    },
}

impl StateMutation {
    /// The entities this mutation is asked to remove, when it is a deletion.
    fn deletion_target(&self) -> Option<(&'static str, Vec<String>)> {
        let (collection, ids) = match self {
            Self::GameDelete { id } => ("games", std::slice::from_ref(id)),
            Self::GamesDelete { ids } => ("games", ids.as_slice()),
            Self::RoleDelete { id, .. } => ("roles", std::slice::from_ref(id)),
            Self::RolesDelete { ids, .. } => ("roles", ids.as_slice()),
            Self::WorkspaceDelete { id } => ("launchWorkspaces", std::slice::from_ref(id)),
            Self::WorkspacesDelete { ids } => ("launchWorkspaces", ids.as_slice()),
            Self::GameWindowDelete { id } => ("gameWindows", std::slice::from_ref(id)),
            Self::MacroDelete { id } => ("macros", std::slice::from_ref(id)),
            Self::MacrosDelete { ids } => ("macros", ids.as_slice()),
            _ => return None,
        };
        Some((collection, ids.to_vec()))
    }

    pub(crate) fn changed_collections(&self) -> Vec<StateCollection> {
        use StateCollection::{GameWindows, Games, LaunchWorkspaces, Macros, Roles};

        match self {
            Self::GameCreate(_) | Self::GameUpdate { .. } | Self::GameResetBuiltin { .. } => {
                vec![Games]
            }
            Self::GameDelete { .. } | Self::GamesDelete { .. } => vec![Games],
            Self::RoleCreate(_)
            | Self::RoleCreateWithId { .. }
            | Self::RoleCreateWithV23Ready { .. }
            | Self::ChromeProfileImportMetadataCommit { .. }
            | Self::ChromeProfileImportMetadataRollback { .. }
            | Self::RoleUpdate { .. }
            | Self::RoleReorder { .. }
            | Self::RoleBrowserDataReset { .. }
            | Self::RoleAssignGameIds(_) => vec![Roles],
            Self::RoleDelete { .. } | Self::RolesDelete { .. } => {
                vec![Roles, LaunchWorkspaces, Macros, GameWindows]
            }
            Self::WorkspaceDelete { .. } | Self::WorkspacesDelete { .. } => {
                vec![LaunchWorkspaces, GameWindows]
            }
            Self::WorkspaceCreate(_)
            | Self::WorkspaceUpdate { .. }
            | Self::WorkspaceReorder { .. }
            | Self::WorkspaceClearRole { .. }
            | Self::WorkspaceSetRoleBrowserZoom { .. } => vec![LaunchWorkspaces],
            Self::WorkspaceWebNavigationCommit { .. } => {
                vec![LaunchWorkspaces, GameWindows]
            }
            Self::GameWindowCreate(_)
            | Self::GameWindowSaveRuntime(_)
            | Self::GameWindowUpdate { .. }
            | Self::GameWindowRuntimeSnapshotBatch { .. }
            | Self::GameWindowsDisplayRemap { .. }
            | Self::GameWindowReorder { .. }
            | Self::GameWindowDelete { .. } => vec![GameWindows],
            Self::MacroCreate(_)
            | Self::MacroUpdate { .. }
            | Self::MacroDelete { .. }
            | Self::MacrosDelete { .. }
            | Self::MacrosClearRole { .. } => vec![Macros],
            Self::QuickAccessPinSet { .. }
            | Self::QuickAccessRecentRecord { .. }
            | Self::QuickAccessRecentClear => Vec::new(),
            Self::DeletionUndo { .. } => {
                vec![Games, Roles, LaunchWorkspaces, GameWindows, Macros]
            }
        }
    }
}

pub struct StateDatabaseWorker {
    sender: Sender<Request>,
    join: Option<JoinHandle<()>>,
}

impl StateDatabaseWorker {
    pub fn start(path: PathBuf) -> CoreResult<Self> {
        let (sender, receiver) = bounded::<Request>(128);
        let (ready_sender, ready_receiver) = bounded(1);
        let join = thread::Builder::new()
            .name("rion-state-db".to_owned())
            .spawn(move || run_worker(path, receiver, ready_sender))
            .map_err(|error| CoreError::StateDatabase(error.to_string()))?;
        match ready_receiver.recv_timeout(WORKER_START_TIMEOUT) {
            Ok(result) => result?,
            Err(RecvTimeoutError::Timeout) => {
                return Err(CoreError::StateDatabase(format!(
                    "state worker startup timed out after {} seconds",
                    WORKER_START_TIMEOUT.as_secs()
                )));
            }
            Err(RecvTimeoutError::Disconnected) => {
                return Err(CoreError::StateDatabase(
                    "state worker stopped during startup".to_owned(),
                ));
            }
        }
        Ok(Self {
            sender,
            join: Some(join),
        })
    }

    pub fn snapshot(&self) -> CoreResult<Value> {
        request(&self.sender, Request::Snapshot)
    }

    pub fn read_collection(&self, collection: String) -> CoreResult<Value> {
        request(&self.sender, |response| {
            Request::ReadCollection(collection, response)
        })
    }

    pub fn read_record(&self, collection: String, id: String) -> CoreResult<Option<Value>> {
        request(&self.sender, |response| Request::ReadRecord {
            collection,
            id,
            response,
        })
    }

    pub fn read_scalar(&self, key: String) -> CoreResult<Option<Value>> {
        request(&self.sender, |response| Request::ReadScalar(key, response))
    }

    pub fn replace_snapshot(&self, snapshot: Value) -> CoreResult<(u64, bool)> {
        request(&self.sender, |response| {
            Request::ReplaceSnapshot(snapshot, response)
        })
    }

    pub fn replace_scalar(&self, key: String, value: Value) -> CoreResult<u64> {
        request(&self.sender, |response| {
            Request::ReplaceScalar(key, value, response)
        })
    }

    /// Lets a worker that outlives one command save its own scalar.
    pub(crate) fn scalar_writer(&self, key: &'static str) -> impl Fn(Value) -> CoreResult<u64> + use<> {
        let sender = self.sender.clone();
        move |value| {
            request(&sender, |response| Request::ReplaceScalar(key.to_owned(), value, response))
        }
    }

    pub(crate) fn mutate(&self, mutation: StateMutation) -> CoreResult<Value> {
        request(&self.sender, |response| {
            Request::DomainMutation(Box::new(mutation), response)
        })
    }

    pub(crate) fn operation_journals(&self) -> CoreResult<Vec<OperationJournalRecord>> {
        request(&self.sender, Request::OperationJournals)
    }

    pub(crate) fn put_operation_journal(&self, record: OperationJournalRecord) -> CoreResult<()> {
        request(&self.sender, |response| {
            Request::OperationJournalPut(record, response)
        })
    }

    pub(crate) fn delete_operation_journal(&self, id: String) -> CoreResult<()> {
        request(&self.sender, |response| {
            Request::OperationJournalDelete(id, response)
        })
    }

    pub(crate) fn transition_chrome_profile_import_journal(
        &self,
        input: crate::chrome_profile_import_contract::ChromeProfileImportJournalTransitionInput,
    ) -> CoreResult<OperationJournalRecord> {
        request(&self.sender, |response| {
            Request::ChromeProfileImportJournalTransition(input, response)
        })
    }

    pub(crate) fn role_session_migration(
        &self,
        role_id: String,
    ) -> CoreResult<Option<RoleSessionMigrationRecord>> {
        request(&self.sender, |response| {
            Request::RoleSessionMigrationRead(role_id, response)
        })
    }

    pub(crate) fn role_session_migrations(&self) -> CoreResult<Vec<RoleSessionMigrationRecord>> {
        request(&self.sender, Request::RoleSessionMigrationList)
    }

    pub(crate) fn prepare_v22_role_session_migrations(
        &self,
        platform: crate::RoleSessionMigrationPlatform,
    ) -> CoreResult<Vec<RoleSessionMigrationRecord>> {
        request(&self.sender, |response| {
            Request::RoleSessionMigrationsPrepareV22(platform, response)
        })
    }

    pub(crate) fn start_role_session_migration(
        &self,
        input: RoleSessionMigrationStartInput,
    ) -> CoreResult<RoleSessionMigrationRecord> {
        request(&self.sender, |response| {
            Request::RoleSessionMigrationStart(input, response)
        })
    }

    pub(crate) fn transition_role_session_migration(
        &self,
        authority: crate::session_migration::TransitionAuthority,
        input: RoleSessionMigrationTransitionInput,
    ) -> CoreResult<RoleSessionMigrationRecord> {
        request(&self.sender, |response| {
            Request::RoleSessionMigrationTransition(authority, input, response)
        })
    }

    pub(crate) fn admit_role_session_recovery(
        &self,
        input: crate::session_recovery::commit::Admission,
    ) -> CoreResult<RoleSessionMigrationRecord> {
        request(&self.sender, |response| {
            Request::RoleSessionRecoveryAdmit(Box::new(input), response)
        })
    }

    pub(crate) fn begin_role_session_migration_import(
        &self,
        expected_platform: crate::RoleSessionMigrationPlatform,
        runtime_contract_version: u32,
        input: RoleSessionMigrationImportBeginInput,
    ) -> CoreResult<RoleSessionMigrationRecord> {
        request(&self.sender, |response| {
            Request::RoleSessionMigrationImportBegin(
                expected_platform,
                runtime_contract_version,
                input,
                response,
            )
        })
    }

    pub fn metadata(&self) -> CoreResult<Value> {
        request(&self.sender, Request::Metadata)
    }

    pub fn macro_configuration(&self) -> CoreResult<(Vec<MacroDefinition>, MacroRuntimeSettings)> {
        request(&self.sender, Request::MacroConfiguration)
    }

    pub fn overlay_configuration(
        &self,
    ) -> CoreResult<(Vec<MacroDefinition>, GameBrowserSettingsRecord)> {
        request(&self.sender, Request::OverlayConfiguration)
    }

    pub fn recover_portable_import(&self, user_data_dir: PathBuf) -> CoreResult<bool> {
        request(&self.sender, |response| {
            Request::RecoverPortableImport(user_data_dir, response)
        })
    }

    pub fn shutdown(&mut self) -> CoreResult<()> {
        if self.join.is_none() {
            return Ok(());
        }
        // Fixed test-only observations retain the last native boundary on a
        // deadline failure; they never decide shutdown or alter its budget.
        #[cfg(test)]
        let observed_at = std::time::Instant::now();
        #[cfg(test)]
        eprintln!(
            "state-worker-shutdown request worker={:?}",
            self.join.as_ref().map(|worker| worker.thread().id())
        );
        let (sender, receiver) = bounded(1);
        let result = match self
            .sender
            .send_timeout(Request::Shutdown(sender), WORKER_SHUTDOWN_TIMEOUT)
        {
            Ok(()) => match receiver.recv_timeout(WORKER_SHUTDOWN_TIMEOUT) {
                Ok(result) => result,
                Err(RecvTimeoutError::Timeout) => Err(CoreError::StateDatabase(format!(
                    "state worker shutdown timed out after {} seconds",
                    WORKER_SHUTDOWN_TIMEOUT.as_secs()
                ))),
                Err(RecvTimeoutError::Disconnected) => Err(CoreError::ShuttingDown),
            },
            Err(SendTimeoutError::Timeout(_)) => Err(CoreError::StateDatabase(format!(
                "state worker shutdown queue timed out after {} seconds",
                WORKER_SHUTDOWN_TIMEOUT.as_secs()
            ))),
            Err(SendTimeoutError::Disconnected(_)) => Err(CoreError::ShuttingDown),
        };
        #[cfg(test)]
        eprintln!(
            "state-worker-shutdown response elapsed_ms={} result={result:?}",
            observed_at.elapsed().as_millis()
        );
        join_worker_if_finished(&mut self.join);
        result
    }
}

impl Drop for StateDatabaseWorker {
    fn drop(&mut self) {
        let _ = self.shutdown();
    }
}

fn request<T>(
    sender: &Sender<Request>,
    create: impl FnOnce(Sender<CoreResult<T>>) -> Request,
) -> CoreResult<T> {
    request_with_timeout(sender, create, WORKER_REQUEST_TIMEOUT)
}

fn request_with_timeout<T>(
    sender: &Sender<Request>,
    create: impl FnOnce(Sender<CoreResult<T>>) -> Request,
    timeout: Duration,
) -> CoreResult<T> {
    let (response_sender, response_receiver) = bounded(1);
    match sender.send_timeout(create(response_sender), timeout) {
        Ok(()) => {}
        Err(SendTimeoutError::Timeout(_)) => {
            return Err(CoreError::StateDatabase(format!(
                "state worker queue timed out after {} milliseconds",
                timeout.as_millis()
            )));
        }
        Err(SendTimeoutError::Disconnected(_)) => return Err(CoreError::ShuttingDown),
    }
    match response_receiver.recv_timeout(timeout) {
        Ok(result) => result,
        Err(RecvTimeoutError::Timeout) => Err(CoreError::StateDatabase(format!(
            "state worker response timed out after {} milliseconds; the operation may still complete",
            timeout.as_millis()
        ))),
        Err(RecvTimeoutError::Disconnected) => Err(CoreError::ShuttingDown),
    }
}

fn run_worker(path: PathBuf, receiver: Receiver<Request>, ready: Sender<CoreResult<()>>) {
    let connection = Connection::open(path)
        .map_err(|error| CoreError::StateDatabase(error.to_string()))
        .and_then(|connection| {
            create_schema(&connection, true)?;
            Ok(connection)
        });
    let mut connection = match connection {
        Ok(connection) => {
            let _ = ready.send(Ok(()));
            connection
        }
        Err(error) => {
            let _ = ready.send(Err(error));
            return;
        }
    };

    while let Ok(message) = receiver.recv() {
        match message {
            Request::Snapshot(response) => {
                let _ = response.send(read_snapshot(&connection));
            }
            Request::ReadCollection(collection, response) => {
                let _ = response.send(read_collection(&connection, &collection));
            }
            Request::ReadRecord {
                collection,
                id,
                response,
            } => {
                let _ = response.send(read_record(&connection, &collection, &id));
            }
            Request::ReadScalar(key, response) => {
                let _ = response.send(read_scalar(&connection, &key));
            }
            Request::ReplaceSnapshot(snapshot, response) => {
                let _ = response.send(replace_snapshot_if_changed(&mut connection, &snapshot));
            }
            Request::ReplaceScalar(key, value, response) => {
                let _ = response.send(replace_scalar(&mut connection, &key, value));
            }
            Request::DomainMutation(mutation, response) => {
                let _ = response.send(apply_domain_mutation(&mut connection, *mutation));
            }
            Request::Metadata(response) => {
                let _ = response.send(read_metadata(&connection));
            }
            Request::MacroConfiguration(response) => {
                let _ = response.send(read_macro_configuration(&connection));
            }
            Request::OverlayConfiguration(response) => {
                let _ = response.send(read_overlay_configuration(&connection));
            }
            Request::RecoverPortableImport(user_data_dir, response) => {
                let result = recover_sqlite_portable_import(&mut connection, &user_data_dir);
                let _ = response.send(result);
            }
            Request::OperationJournals(response) => {
                let _ = response.send(read_operation_journals(&connection));
            }
            Request::OperationJournalPut(record, response) => {
                let _ = response.send(put_operation_journal(&connection, &record));
            }
            Request::OperationJournalDelete(id, response) => {
                let _ = response.send(delete_operation_journal(&connection, &id));
            }
            Request::ChromeProfileImportJournalTransition(input, response) => {
                let _ = response.send(
                    crate::chrome_profile_import_contract::apply_journal_transition(
                        &mut connection,
                        input,
                    ),
                );
            }
            Request::RoleSessionMigrationRead(role_id, response) => {
                let _ = response.send(crate::session_migration::read(&connection, &role_id));
            }
            Request::RoleSessionMigrationList(response) => {
                let _ = response.send(crate::session_migration::list(&connection));
            }
            Request::RoleSessionMigrationsPrepareV22(platform, response) => {
                let _ = response.send(crate::session_migration::prepare_v22_role_journals(
                    &mut connection,
                    platform,
                ));
            }
            Request::RoleSessionMigrationStart(input, response) => {
                let _ = response.send(crate::session_migration::start(&mut connection, input));
            }
            Request::RoleSessionRecoveryAdmit(input, response) => {
                let _ = response.send(crate::session_recovery::commit::admit(
                    &mut connection,
                    *input,
                ));
            }
            Request::RoleSessionMigrationImportBegin(
                expected_platform,
                runtime_contract_version,
                input,
                response,
            ) => {
                let _ = response.send(
                    crate::session_migration::begin_role_session_migration_import(
                        &mut connection,
                        expected_platform,
                        runtime_contract_version,
                        input,
                    ),
                );
            }
            Request::RoleSessionMigrationTransition(authority, input, response) => {
                let _ = response.send(crate::session_migration::transition(
                    &mut connection,
                    authority,
                    input,
                ));
            }
            Request::Shutdown(response) => {
                #[cfg(test)]
                let observed_at = std::time::Instant::now();
                #[cfg(test)]
                eprintln!(
                    "state-worker-shutdown checkpoint-enter worker={:?}",
                    thread::current().id()
                );
                let checkpoint = connection
                    .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                    .map_err(|error| CoreError::StateDatabase(error.to_string()));
                #[cfg(test)]
                eprintln!(
                    "state-worker-shutdown checkpoint-exit elapsed_ms={} result={checkpoint:?}",
                    observed_at.elapsed().as_millis()
                );
                if let Err(error) = checkpoint {
                    let _ = response.send(Err(error));
                    continue;
                }
                match connection.close() {
                    Ok(()) => {
                        #[cfg(test)]
                        eprintln!(
                            "state-worker-shutdown close-exit elapsed_ms={} result=Ok",
                            observed_at.elapsed().as_millis()
                        );
                        let _ = response.send(Ok(()));
                        return;
                    }
                    Err((returned, error)) => {
                        connection = returned;
                        let _ = response.send(Err(CoreError::StateDatabase(error.to_string())));
                    }
                }
            }
        }
    }
}
