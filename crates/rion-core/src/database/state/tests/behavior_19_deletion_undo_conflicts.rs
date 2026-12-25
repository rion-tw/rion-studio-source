fn undoable_delete(connection: &mut Connection, mutation: StateMutation) -> DeletionUndoRecord {
    let mut result = apply_domain_mutation(connection, mutation).unwrap();
    serde_json::from_value(result["deletionUndo"].take()).unwrap()
}

fn undo_deletion(connection: &mut Connection, record: DeletionUndoRecord) -> CoreResult<Value> {
    apply_domain_mutation(
        connection,
        StateMutation::DeletionUndo { record: Box::new(record), initializations: Vec::new() },
    )
}

fn create_undo_window(connection: &mut Connection, name: &str) {
    let window = prune_window(PRUNE_WINDOW_OTHER, name, Vec::new(), "");
    let input = serde_json::from_value(json!({
        "name": name, "targetDisplay": window["targetDisplay"], "placement": window["placement"]
    }))
    .unwrap();
    apply_domain_mutation(connection, StateMutation::GameWindowCreate(input)).unwrap();
}

#[test]
fn an_undone_game_window_takes_a_free_name_when_its_own_was_reused() {
    let mut connection = prune_fixture();
    let before = prune_saved_windows(&connection);
    let deletion = StateMutation::GameWindowDelete { id: PRUNE_WINDOW_MIXED.to_owned() };
    let record = undoable_delete(&mut connection, deletion);
    create_undo_window(&mut connection, "MIXED");

    undo_deletion(&mut connection, record).unwrap();

    let windows = prune_saved_windows(&connection);
    let restored = prune_saved_window(&windows, PRUNE_WINDOW_MIXED);
    assert_eq!(restored.name, "Mixed (2)");
    assert_eq!(restored.tabs, prune_saved_window(&before, PRUNE_WINDOW_MIXED).tabs);
}

#[test]
fn an_undo_that_would_exceed_the_window_limit_changes_nothing() {
    let mut connection = prune_fixture();
    let deletion = StateMutation::GameWindowDelete { id: PRUNE_WINDOW_MIXED.to_owned() };
    let record = undoable_delete(&mut connection, deletion);
    for index in prune_saved_windows(&connection).len()..32 {
        create_undo_window(&mut connection, &format!("Extra {index}"));
    }

    let error = undo_deletion(&mut connection, record.clone()).unwrap_err();
    assert_eq!(error.code(), "GAME_WINDOW_LIMIT_REACHED");
    assert_eq!(prune_saved_windows(&connection).len(), 32);

    let room = StateMutation::GameWindowDelete { id: PRUNE_WINDOW_OTHER.to_owned() };
    apply_domain_mutation(&mut connection, room).unwrap();
    undo_deletion(&mut connection, record).unwrap();
    assert_eq!(prune_saved_windows(&connection).len(), 32);
}

#[test]
fn an_undone_role_returns_to_windows_that_were_saved_again_meanwhile() {
    let mut connection = prune_fixture();
    let before = prune_saved_windows(&connection);
    let record = undoable_delete(
        &mut connection,
        StateMutation::RoleDelete { id: "r1".to_owned(), operation_id: None },
    );
    for (id, name) in [(PRUNE_WINDOW_MIXED, "Renamed"), (PRUNE_WINDOW_SINGLE_ROLE, "Emptied")] {
        let input = serde_json::from_value(json!({ "name": name })).unwrap();
        apply_domain_mutation(
            &mut connection,
            StateMutation::GameWindowUpdate { id: id.to_owned(), input },
        )
        .unwrap();
    }

    undo_deletion(&mut connection, record).unwrap();

    let windows = prune_saved_windows(&connection);
    for (id, name) in [(PRUNE_WINDOW_MIXED, "Renamed"), (PRUNE_WINDOW_SINGLE_ROLE, "Emptied")] {
        let window = prune_saved_window(&windows, id);
        assert_eq!(window.name, name);
        assert_eq!(window.tabs, prune_saved_window(&before, id).tabs);
        assert!(window.active_tab_id.is_some());
    }
}

#[test]
fn an_undone_role_or_workspace_takes_a_free_name_and_a_reused_shortcut_is_refused() {
    let mut connection = targeted_fixture();
    let record = undoable_delete(
        &mut connection,
        StateMutation::RoleDelete { id: "r1".to_owned(), operation_id: None },
    );
    let input = serde_json::from_value(json!({ "name": "R1" })).unwrap();
    apply_domain_mutation(
        &mut connection,
        StateMutation::RoleUpdate { id: "r2".to_owned(), input },
    )
    .unwrap();
    undo_deletion(&mut connection, record).unwrap();
    let roles = read_typed_collection::<StateRoleRecord>(&connection, "roles").unwrap();
    assert_eq!(
        roles.iter().map(|role| role.name.as_str()).collect::<Vec<_>>(),
        ["r1 (2)", "R1"]
    );

    let shortcut = |id: &str| StateMutation::MacroUpdate {
        id: id.to_owned(),
        input: serde_json::from_value(json!({
            "roleIds": ["r1"], "setTrigger": true,
            "trigger": { "code": "F6", "ctrl": false, "alt": false, "shift": false, "meta": false }
        }))
        .unwrap(),
    };
    apply_domain_mutation(&mut connection, shortcut("m1")).unwrap();
    let record =
        undoable_delete(&mut connection, StateMutation::MacroDelete { id: "m1".to_owned() });
    apply_domain_mutation(&mut connection, shortcut("m2")).unwrap();
    let error = undo_deletion(&mut connection, record).unwrap_err();
    assert_eq!(error.code(), "MACRO_TRIGGER_CONFLICT");
}
