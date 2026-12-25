/// Everything one deletion changed, in foreign-key order. It lives only in
/// process memory: undo is an immediate correction, not a second backup.
#[derive(Debug, Clone, serde::Deserialize, PartialEq, serde::Serialize)]
pub(crate) struct DeletionUndoRecord {
    entities: Vec<DeletionUndoEntity>,
    quick_access: Option<(Value, Value)>,
    role_data: Vec<DeletedRoleData>,
}

/// Browser data that stays on disk while its Role's deletion can be undone.
#[derive(Debug, Clone, serde::Deserialize, PartialEq, serde::Serialize)]
pub(crate) struct DeletedRoleData {
    pub(crate) role_id: String,
    /// The committed journal that erases the data at the latest on the next start.
    pub(crate) operation_id: String,
    /// The exact row that proves which session store the Role owns.
    session_migration: Option<serde_json::Map<String, Value>>,
}

#[derive(Debug, Clone, serde::Deserialize, PartialEq, serde::Serialize)]
struct DeletionUndoEntity {
    collection: String,
    ordinal: usize,
    before: Value,
    /// `None` when the deletion removed the entity itself.
    after: Option<Value>,
}

pub(crate) const ROLE_DELETE_JOURNAL_KIND: &str = "role_delete_v1";

pub(crate) const DELETION_UNDO_WINDOW_LIMIT: &str = "DELETION_UNDO_WINDOW_LIMIT";

const MAX_NAME_CHARACTERS: usize = 80;

const DELETION_UNDO_COLLECTIONS: [&str; 5] =
    ["games", "roles", "launchWorkspaces", "gameWindows", "macros"];

struct DeletionUndoBaseline {
    /// Payloads without images, which only the deleted entities need.
    collections: Vec<(&'static str, Vec<Value>)>,
    targets: Vec<Value>,
    quick_access: Option<Value>,
    session_migrations: Vec<serde_json::Map<String, Value>>,
}

impl DeletionUndoRecord {
    pub(crate) fn role_data(&self) -> &[DeletedRoleData] {
        &self.role_data
    }

    pub(crate) fn removed_role_ids(&self) -> Vec<String> {
        self.removed_ids("roles")
    }

    pub(crate) fn removed_count(&self) -> usize {
        self.entities.iter().filter(|entity| entity.after.is_none()).count()
    }

    fn removed_ids(&self, collection: &str) -> Vec<String> {
        self.entities
            .iter()
            .filter(|entity| entity.collection == collection && entity.after.is_none())
            .filter_map(|entity| entity_id(&entity.before).map(str::to_owned))
            .collect()
    }
}

fn entity_id(value: &Value) -> Option<&str> {
    value.get("id").and_then(Value::as_str)
}

fn deletion_undo_baseline(
    connection: &Connection,
    target_collection: &str,
    target_ids: &[String],
) -> CoreResult<DeletionUndoBaseline> {
    let collections = DELETION_UNDO_COLLECTIONS
        .into_iter()
        .map(|collection| {
            Ok((collection, read_payload_rows(connection, collection_table(collection)?.0)?))
        })
        .collect::<CoreResult<Vec<_>>>()?;
    let targets = target_ids
        .iter()
        .filter_map(|id| read_record(connection, target_collection, id).transpose())
        .collect::<CoreResult<Vec<_>>>()?;
    Ok(DeletionUndoBaseline {
        collections,
        targets,
        quick_access: read_scalar(connection, "quickAccessPreferences")?,
        session_migrations: read_session_migration_rows(connection)?,
    })
}

fn read_session_migration_rows(
    connection: &Connection,
) -> CoreResult<Vec<serde_json::Map<String, Value>>> {
    use rusqlite::types::ValueRef;
    let database_error = |error: rusqlite::Error| CoreError::StateDatabase(error.to_string());
    let mut statement =
        connection.prepare("SELECT * FROM role_session_migrations").map_err(database_error)?;
    let columns = statement.column_names().map(str::to_owned).collect::<Vec<_>>();
    let mut rows = statement.query([]).map_err(database_error)?;
    let mut records = Vec::new();
    while let Some(row) = rows.next().map_err(database_error)? {
        let mut record = serde_json::Map::new();
        for (index, column) in columns.iter().enumerate() {
            let value = match row.get_ref(index).map_err(database_error)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(value) => value.into(),
                ValueRef::Text(value) => String::from_utf8_lossy(value).into_owned().into(),
                ValueRef::Real(_) | ValueRef::Blob(_) => {
                    return Err(CoreError::StateDatabase(format!(
                        "stored session evidence column {column} is invalid"
                    )));
                }
            };
            record.insert(column.clone(), value);
        }
        records.push(record);
    }
    Ok(records)
}

fn restore_session_migration_row(
    transaction: &Transaction<'_>,
    record: &serde_json::Map<String, Value>,
) -> CoreResult<()> {
    let columns = record.keys().map(String::as_str).collect::<Vec<_>>();
    let placeholders = (1..=columns.len()).map(|index| format!("?{index}")).collect::<Vec<_>>();
    let values = record.values().map(|value| match value {
        Value::Null => rusqlite::types::Value::Null,
        Value::Number(number) => number.as_i64().unwrap_or_default().into(),
        value => value.as_str().unwrap_or_default().to_owned().into(),
    });
    transaction
        .execute(
            &format!(
                "INSERT INTO role_session_migrations({}) VALUES({})",
                columns.join(","),
                placeholders.join(",")
            ),
            rusqlite::params_from_iter(values),
        )
        .map(|_| ())
        .map_err(|error| CoreError::StateDatabase(error.to_string()))
}

fn read_entities(connection: &Connection, collection: &str) -> CoreResult<Vec<Value>> {
    match read_collection(connection, collection)? {
        Value::Array(values) => Ok(values),
        _ => Err(CoreError::StateDatabase(format!("stored {collection} are invalid"))),
    }
}

/// Compares the exact rows around one deletion inside its own transaction.
fn capture_deletion_undo(
    connection: &Connection,
    DeletionUndoBaseline {
        collections,
        targets,
        quick_access,
        session_migrations,
    }: DeletionUndoBaseline,
) -> CoreResult<Option<DeletionUndoRecord>> {
    let mut entities = Vec::new();
    for (collection, before) in collections {
        let table = collection_table(collection)?.0;
        let after = read_payload_rows(connection, table)?;
        for (ordinal, value) in before.into_iter().enumerate() {
            let current = after.iter().find(|candidate| entity_id(candidate) == entity_id(&value));
            if current == Some(&value) {
                continue;
            }
            let mut entity = DeletionUndoEntity {
                collection: collection.to_owned(),
                ordinal,
                before: value,
                after: current.cloned(),
            };
            if let Some(after) = &mut entity.after {
                // A surviving entity keeps its images, so both sides share them.
                let id = entity_id(after).unwrap_or_default().to_owned();
                for side in [&mut entity.before, after] {
                    restore_entity_images(connection, table, std::slice::from_mut(side), Some(&id))?;
                }
            } else if let Some(target) =
                targets.iter().find(|target| entity_id(target) == entity_id(&entity.before))
            {
                entity.before = target.clone();
            }
            entities.push(entity);
        }
    }
    if entities.iter().all(|entity| entity.after.is_some()) {
        return Ok(None);
    }
    let quick_access = quick_access
        .zip(read_scalar(connection, "quickAccessPreferences")?)
        .filter(|(before, after)| before != after);
    let mut record = DeletionUndoRecord { entities, quick_access, role_data: Vec::new() };
    let removed = record.removed_role_ids();
    for journal in read_operation_journals(connection)? {
        let role_id = journal.payload.get("roleId").and_then(Value::as_str);
        let Some(role_id) = role_id.filter(|id| removed.iter().any(|removed| removed == id)) else {
            continue;
        };
        if journal.kind != ROLE_DELETE_JOURNAL_KIND || journal.phase != "committed" {
            continue;
        }
        record.role_data.push(DeletedRoleData {
            role_id: role_id.to_owned(),
            session_migration: session_migrations
                .iter()
                .find(|row| row.get("role_id").and_then(Value::as_str) == Some(role_id))
                .cloned(),
            operation_id: journal.id,
        });
    }
    Ok(Some(record))
}

/// Puts removed entities back and reverses the references the deletion cleared.
/// An entity edited since then keeps its newer content; a Game Window saved
/// since then only takes back the tabs the deletion removed.
fn restore_deletion(
    transaction: &Transaction<'_>,
    record: DeletionUndoRecord,
) -> CoreResult<usize> {
    let mut restored = 0;
    for collection in DELETION_UNDO_COLLECTIONS {
        let mut values = read_entities(transaction, collection)?;
        let mut changed_ids = Vec::new();
        for entity in record.entities.iter().filter(|entity| entity.collection == collection) {
            let Some(id) = entity_id(&entity.before) else { continue };
            let position = values.iter().position(|value| entity_id(value) == Some(id));
            match (position, &entity.after) {
                (None, None) => {
                    let mut value = entity.before.clone();
                    if collection != "macros" {
                        use_free_name(&mut value, &values);
                    }
                    values.insert(entity.ordinal.min(values.len()), value);
                    restored += 1;
                }
                (Some(position), Some(after)) if values[position] == *after => {
                    values[position] = entity.before.clone();
                }
                (Some(position), Some(after)) if collection == "gameWindows" => {
                    if !restore_window_tabs(&mut values[position], &entity.before, after) {
                        continue;
                    }
                }
                _ => continue,
            }
            changed_ids.push(id.to_owned());
        }
        if changed_ids.is_empty() {
            continue;
        }
        match collection {
            "macros" => {
                validate_macro_graph(&values)?;
                let macros = typed_values::<StateMacroRecord>(&values)?;
                for restored in &macros {
                    if changed_ids.contains(&restored.id) {
                        crate::domain::validate_macro_candidate(
                            &macros,
                            restored,
                            Some(&restored.id),
                        )?;
                    }
                }
            }
            "gameWindows" => {
                crate::domain::validate_game_window_collection(&typed_values(&values)?).map_err(
                    |error| match error.code() {
                        "GAME_WINDOW_LIMIT_REACHED" => CoreError::Domain {
                            code: DELETION_UNDO_WINDOW_LIMIT,
                            message: "There is no room to restore the deleted game window."
                                .to_owned(),
                        },
                        _ => error,
                    },
                )?;
            }
            _ => {}
        }
        for (ordinal, value) in values.iter().enumerate() {
            if !entity_id(value).is_some_and(|id| changed_ids.iter().any(|changed| changed == id)) {
                continue;
            }
            match collection {
                "launchWorkspaces" => upsert_workspace(transaction, value, ordinal)?,
                "gameWindows" => upsert_game_window(transaction, value, ordinal)?,
                "macros" => upsert_macro(transaction, value, ordinal)?,
                table => upsert_entity(transaction, table, value, ordinal)?,
            }
        }
        let ordered = values.iter().filter_map(entity_id).map(str::to_owned).collect::<Vec<_>>();
        update_ordinals(transaction, collection_table(collection)?.0, &ordered)?;
    }
    for data in &record.role_data {
        if let Some(row) = &data.session_migration {
            restore_session_migration_row(transaction, row)?;
        }
        // A journal left behind would erase the restored Role at the next start.
        transaction
            .execute("DELETE FROM operation_journal WHERE id=?1", params![data.operation_id])
            .map_err(|error| CoreError::StateDatabase(error.to_string()))?;
    }
    if let Some((before, after)) = record.quick_access
        && read_scalar(transaction, "quickAccessPreferences")? == Some(after)
    {
        transaction
            .execute(
                "UPDATE settings SET payload_json=?1 WHERE key='quickAccessPreferences'",
                params![serialize_payload(&before)?],
            )
            .map_err(|error| CoreError::StateDatabase(error.to_string()))?;
    }
    Ok(restored)
}

fn typed_values<T: serde::de::DeserializeOwned>(values: &[Value]) -> CoreResult<Vec<T>> {
    serde_json::from_value(Value::Array(values.to_vec()))
        .map_err(|error| CoreError::StateDatabase(format!("restored state is invalid: {error}")))
}

/// Something created after the deletion may have taken the name. Role names only
/// have to differ within one Game.
fn use_free_name(value: &mut Value, others: &[Value]) {
    let Some(name) = value.get("name").and_then(Value::as_str).map(str::to_owned) else { return };
    let taken = others
        .iter()
        .filter(|other| other.get("gameId") == value.get("gameId"))
        .filter_map(|other| other.get("name").and_then(Value::as_str))
        .map(str::to_lowercase)
        .collect::<std::collections::HashSet<_>>();
    if !taken.contains(&name.to_lowercase()) {
        return;
    }
    let free = (2..).find_map(|index| {
        let suffix = format!(" ({index})");
        let kept = name.chars().take(MAX_NAME_CHARACTERS - suffix.len()).collect::<String>();
        let candidate = format!("{}{suffix}", kept.trim_end());
        (!taken.contains(&candidate.to_lowercase())).then_some(candidate)
    });
    value["name"] = json!(free);
}

/// Reverses only the tabs the deletion removed or changed, and leaves the rest
/// of a window that was saved again since then alone.
fn restore_window_tabs(current: &mut Value, before: &Value, after: &Value) -> bool {
    fn tabs(window: &Value) -> &[Value] {
        window.get("tabs").and_then(Value::as_array).map_or(&[], Vec::as_slice)
    }
    let is_same = |left: &Value, right: &Value| {
        entity_id(left) == entity_id(right)
            || (left.get("tabType") == right.get("tabType")
                && left.get("sourceId") == right.get("sourceId"))
    };
    let mut restored = tabs(current).to_vec();
    let mut changed = false;
    let mut insert_at = 0;
    for tab in tabs(before) {
        let left = tabs(after).iter().find(|left| entity_id(left) == entity_id(tab));
        if let Some(index) = restored.iter().position(|candidate| is_same(candidate, tab)) {
            if left.is_some_and(|left| left != tab && restored[index] == *left) {
                restored[index] = tab.clone();
                changed = true;
            }
            insert_at = index + 1;
        } else if left.is_none() {
            restored.insert(insert_at, tab.clone());
            insert_at += 1;
            changed = true;
        }
    }
    if changed {
        current["tabs"] = Value::Array(restored);
        if current.get("activeTabId").is_none_or(Value::is_null) {
            current["activeTabId"] = before["activeTabId"].clone();
        }
    }
    changed
}

fn restored_references_exist(transaction: &Transaction<'_>) -> CoreResult<()> {
    let games = read_entities(transaction, "games")?;
    let missing_game = read_entities(transaction, "roles")?.iter().any(|role| {
        let game_id = role.get("gameId").and_then(Value::as_str);
        !games.iter().any(|game| entity_id(game) == game_id)
    });
    if missing_game {
        return Err(CoreError::Domain {
            code: "DELETION_UNDO_CONFLICT",
            message: "The game used by the deleted role no longer exists.".to_owned(),
        });
    }
    Ok(())
}
