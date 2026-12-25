const TARGETED_FIXTURE_TIMESTAMP: &str = "2026-01-01T00:00:00Z";
const TARGETED_PNG_A: &str = "data:image/png;base64,AQIDBA==";
const TARGETED_PNG_B: &str = "data:image/png;base64,BQYHCA==";

fn targeted_rect(x: f64, width: f64) -> Value {
    json!({ "x": x, "y": 0.0, "width": width, "height": 1.0 })
}

fn targeted_macro(id: &str, role_id: &str) -> Value {
    json!({
        "id": id, "enabled": true, "name": id, "roleIds": [role_id],
        "repeat": { "type": "once" },
        "steps": [
            { "id": "step-1", "type": "delay", "ms": 1 },
            { "id": "step-2", "type": "delay", "ms": 2 }
        ],
        "createdAt": TARGETED_FIXTURE_TIMESTAMP, "updatedAt": TARGETED_FIXTURE_TIMESTAMP
    })
}

fn targeted_workspace(id: &str, role_id: &str) -> Value {
    json!({
        "id": id, "name": id, "template": "two_columns",
        "slots": [
            { "id": "slot-1", "roleId": role_id, "rect": targeted_rect(0.0, 0.5) },
            { "id": "slot-2", "rect": targeted_rect(0.5, 0.5) }
        ],
        "createdAt": TARGETED_FIXTURE_TIMESTAMP, "updatedAt": TARGETED_FIXTURE_TIMESTAMP
    })
}

fn targeted_fixture() -> Connection {
    let mut connection = Connection::open_in_memory().unwrap();
    create_schema(&connection, false).unwrap();
    let game = |id: &str| {
        json!({
            "id": id, "source": "custom", "name": id,
            "defaultLaunchUrl": "https://example.test/play", "browserLaunchMode": "inherit",
            "createdAt": TARGETED_FIXTURE_TIMESTAMP, "updatedAt": TARGETED_FIXTURE_TIMESTAMP
        })
    };
    let role = |id: &str, cover: &str| {
        json!({
            "id": id, "gameId": "g1", "name": id, "launchUrl": "https://example.test/play",
            "notes": "", "coverImageDataUrl": cover,
            "createdAt": TARGETED_FIXTURE_TIMESTAMP, "updatedAt": TARGETED_FIXTURE_TIMESTAMP
        })
    };
    replace_snapshot(
        &mut connection,
        &json!({
            "games": [game("g1"), game("g2")],
            "roles": [role("r1", TARGETED_PNG_A), role("r2", TARGETED_PNG_B)],
            "launchWorkspaces": [targeted_workspace("w1", "r1"), targeted_workspace("w2", "r2")],
            "gameWindows": [],
            "macros": [targeted_macro("m1", "r1"), targeted_macro("m2", "r2")]
        }),
    )
    .unwrap();
    connection
}

fn targeted_rowids(connection: &Connection, sql: &str, id: &str) -> Vec<i64> {
    let mut statement = connection.prepare(sql).unwrap();
    statement
        .query_map(params![id], |row| row.get::<_, i64>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
}

fn targeted_macro_step_rowids(connection: &Connection, macro_id: &str) -> Vec<i64> {
    targeted_rowids(
        connection,
        "SELECT rowid FROM macro_steps WHERE macro_id=?1 ORDER BY ordinal",
        macro_id,
    )
}

fn targeted_workspace_slot_rowids(connection: &Connection, workspace_id: &str) -> Vec<i64> {
    targeted_rowids(
        connection,
        "SELECT rowid FROM workspace_slots WHERE workspace_id=?1 ORDER BY ordinal",
        workspace_id,
    )
}

fn targeted_role_image_rowids(connection: &Connection, role_id: &str) -> Vec<i64> {
    targeted_rowids(
        connection,
        "SELECT rowid FROM role_images WHERE role_id=?1 ORDER BY field",
        role_id,
    )
}

#[test]
fn reading_one_role_loads_only_that_roles_images() {
    let connection = targeted_fixture();
    // A single-record read must not touch other Roles' image rows; a row that
    // cannot be decoded proves the read never scans it.
    connection
        .execute(
            "UPDATE role_images SET data='not a blob' WHERE role_id='r2'",
            [],
        )
        .unwrap();

    let role = read_record(&connection, "roles", "r1").unwrap().unwrap();

    assert_eq!(role["coverImageDataUrl"], TARGETED_PNG_A);
    assert!(read_record(&connection, "roles", "r2").is_err());
}

#[test]
fn role_delete_rewrites_only_workspaces_and_macros_that_referenced_it() {
    let mut connection = targeted_fixture();
    let unrelated_steps = targeted_macro_step_rowids(&connection, "m2");
    let unrelated_slots = targeted_workspace_slot_rowids(&connection, "w2");

    apply_domain_mutation(
        &mut connection,
        StateMutation::RoleDelete {
            id: "r1".to_owned(),
            operation_id: None,
        },
    )
    .unwrap();

    assert_eq!(targeted_macro_step_rowids(&connection, "m2"), unrelated_steps);
    assert_eq!(targeted_workspace_slot_rowids(&connection, "w2"), unrelated_slots);
    let macros = read_typed_collection::<StateMacroRecord>(&connection, "macros").unwrap();
    assert!(macros[0].role_ids.is_empty());
    assert_eq!(macros[1].role_ids, ["r2"]);
    let workspaces =
        read_typed_collection::<StateLaunchWorkspaceRecord>(&connection, "launchWorkspaces")
            .unwrap();
    assert_eq!(workspaces[0].slots[0].role_id, None);
    assert_eq!(workspaces[1].slots[0].role_id.as_deref(), Some("r2"));
    assert_eq!(
        connection
            .query_row(
                "SELECT COUNT(*) FROM workspace_slots WHERE role_id='r1'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .unwrap(),
        0
    );
}

#[test]
fn bulk_role_delete_rewrites_only_workspaces_and_macros_that_referenced_them() {
    let mut connection = targeted_fixture();
    let unrelated_steps = targeted_macro_step_rowids(&connection, "m2");
    let unrelated_slots = targeted_workspace_slot_rowids(&connection, "w2");

    apply_domain_mutation(
        &mut connection,
        StateMutation::RolesDelete {
            ids: vec!["r1".to_owned(), "missing".to_owned()],
            operation_ids: Default::default(),
        },
    )
    .unwrap();

    assert_eq!(targeted_macro_step_rowids(&connection, "m2"), unrelated_steps);
    assert_eq!(targeted_workspace_slot_rowids(&connection, "w2"), unrelated_slots);
    let macros = read_typed_collection::<StateMacroRecord>(&connection, "macros").unwrap();
    assert!(macros[0].role_ids.is_empty());
}

#[test]
fn role_game_assignment_rewrites_only_assigned_roles() {
    let mut connection = targeted_fixture();
    let unrelated_images = targeted_role_image_rowids(&connection, "r2");
    assert_eq!(unrelated_images.len(), 1);

    apply_domain_mutation(
        &mut connection,
        StateMutation::RoleAssignGameIds(vec![crate::model::RoleGameAssignmentRecord {
            role_id: "r1".to_owned(),
            game_id: "g2".to_owned(),
        }]),
    )
    .unwrap();

    assert_eq!(targeted_role_image_rowids(&connection, "r2"), unrelated_images);
    let roles = read_typed_collection::<StateRoleRecord>(&connection, "roles").unwrap();
    assert_eq!(roles[0].game_id, "g2");
    assert_eq!(roles[0].cover_image_data_url.as_deref(), Some(TARGETED_PNG_A));
    assert_eq!(roles[1].game_id, "g1");
    assert_eq!(roles[1].cover_image_data_url.as_deref(), Some(TARGETED_PNG_B));
}

#[test]
fn macro_and_workspace_mutations_check_roles_without_loading_their_images() {
    let mut connection = targeted_fixture();
    // An image row that cannot be decoded proves none of these reads scans it.
    connection
        .execute(
            "UPDATE role_images SET data='not a blob' WHERE role_id='r2'",
            [],
        )
        .unwrap();

    for mutation in [
        StateMutation::MacroUpdate {
            id: "m1".to_owned(),
            input: crate::model::MacroUpdateInputRecord {
                enabled: Some(false),
                ..Default::default()
            },
        },
        StateMutation::WorkspaceUpdate {
            id: "w1".to_owned(),
            input: crate::model::WorkspaceUpdateInputRecord {
                name: Some("Renamed".to_owned()),
                ..Default::default()
            },
        },
        StateMutation::RoleDelete {
            id: "r1".to_owned(),
            operation_id: None,
        },
    ] {
        apply_domain_mutation(&mut connection, mutation).unwrap();
    }
    let missing = apply_domain_mutation(
        &mut connection,
        StateMutation::MacroUpdate {
            id: "m2".to_owned(),
            input: crate::model::MacroUpdateInputRecord {
                role_ids: Some(vec!["r1".to_owned()]),
                ..Default::default()
            },
        },
    )
    .unwrap_err();
    assert_eq!(missing.code(), "MACRO_ROLE_ID_INVALID");
}
