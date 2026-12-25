fn preview_error(source: &Value) -> Option<CoreError> {
    PortableRuntime::default()
        .preview(
            &source.to_string(),
            "/tmp/import.json".to_owned(),
            empty_snapshot(),
        )
        .err()
}

#[test]
fn import_rejects_macro_input_the_editor_rejects() {
    let mut source = fixture_value(23);
    source["macros"][0]["steps"] = json!([
        {"id":"key","type":"key","code":"KeyA","modifiers":["shift","ctrl","shift"]},
        {"id":"click","type":"click","unit":"px","xPx":10.4,"yPx":-3}
    ]);
    source["macros"][0]["trigger"] =
        json!({"code":"KeyT","ctrl":false,"alt":true,"shift":false,"meta":false});
    source["macros"][0]["shortcutSourceScope"] = json!({"type":"all_execution_roles"});
    let normalized = normalize(&source.to_string()).unwrap();
    assert_eq!(
        normalized["macros"][0]["steps"][0]["modifiers"],
        json!(["ctrl", "shift"])
    );
    assert_eq!(normalized["macros"][0]["steps"][1]["xPx"], json!(10.0));

    for (field, step) in [
        ("code", json!({"id":"a","type":"key","code":"Key A"})),
        (
            "primary",
            json!({"id":"a","type":"key","code":"KeyA","modifiers":["primary","ctrl"]}),
        ),
        (
            "modifier key",
            json!({"id":"a","type":"key","code":"ShiftLeft","modifiers":["ctrl"]}),
        ),
        (
            "percent",
            json!({"id":"a","type":"click","xPercent":150,"yPercent":0}),
        ),
    ] {
        let mut invalid = source.clone();
        invalid["macros"][0]["steps"] = json!([step]);
        assert!(preview_error(&invalid).is_some(), "{field}");
    }
    let mut invalid = source;
    invalid["macros"][0]["trigger"]["code"] = json!("not a key");
    assert!(preview_error(&invalid).is_some());
}

#[test]
fn import_preview_rejects_images_the_state_database_cannot_store() {
    for image in [
        "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        "data:image/png;base64,not base64",
    ] {
        let mut source = fixture_value(23);
        source["roles"][0]["coverImageDataUrl"] = json!(image);
        assert!(preview_error(&source).is_some(), "{image}");
    }
    let mut source = fixture_value(23);
    source["roles"][0]["coverImageDataUrl"] = json!("data:image/png;base64,AQ==");
    assert!(preview_error(&source).is_none());
}

#[test]
fn import_keeps_a_game_window_without_visible_tabs_inactive() {
    let mut source = fixture_value(23);
    source["gameWindows"] = json!([{
        "id":"00000000-0000-4000-8000-000000000001","name":"Window",
        "targetDisplay":{"id":1,"fingerprint":null},
        "placement":{
            "savedWorkArea":{"x":0,"y":0,"width":1920,"height":1080},
            "normalBounds":{"x":0,"y":0,"width":1280,"height":720},
            "presentation":"normal"
        },
        "tabs":[{
            "id":"00000000-0000-4000-8000-000000000002","tabType":"role","sourceId":"r1","name":"Role",
            "roleSlots":[{"slotId":"slot-1","roleId":"r1","rect":{"x":0,"y":0,"width":1,"height":1}}],
            "workspaceSlots":[],"hidden":true,"audioMuted":false
        }]
    }]);
    let mut runtime = PortableRuntime::default();
    let preview = runtime
        .preview(
            &source.to_string(),
            "/tmp/import.json".to_owned(),
            empty_snapshot(),
        )
        .unwrap();
    let prepared = runtime
        .prepare_apply(
            &preview.import_id,
            all_selection(),
            Vec::new(),
            empty_snapshot(),
        )
        .unwrap();

    let window = &prepared.snapshot.game_windows[0];
    assert!(window.tabs[0].hidden);
    assert_eq!(window.active_tab_id, None);
}

#[test]
fn a_macro_awaiting_a_conflict_decision_is_not_a_missing_dependency() {
    let mut runtime = PortableRuntime::default();
    let first = runtime
        .preview(
            &fixture(23),
            "/tmp/import.json".to_owned(),
            empty_snapshot(),
        )
        .unwrap();
    let mut snapshot = runtime
        .prepare_apply(
            &first.import_id,
            all_selection(),
            Vec::new(),
            empty_snapshot(),
        )
        .unwrap()
        .snapshot;
    let mut twin = snapshot.macros[0].clone();
    twin.id = "twin".to_owned();
    snapshot.macros.push(twin);

    let mut source = fixture_value(23);
    source["macros"].as_array_mut().unwrap().push(json!({
        "id":"caller","activationMode":"press","name":"Caller","roleIds":["r1"],
        "repeat":{"type":"once"},"steps":[{"id":"call","type":"macro","macroId":"m1"}]
    }));
    let preview = runtime
        .preview(
            &source.to_string(),
            "/tmp/import.json".to_owned(),
            snapshot.clone(),
        )
        .unwrap();
    assert_eq!(preview.conflicts.len(), 1);
    assert!(
        preview
            .warnings
            .iter()
            .all(|warning| warning.code != "MACRO_SKIPPED_MISSING_DEPENDENCY")
    );
    assert_eq!(preview.operations.macros.create, 1);

    // A skipped callee is really missing, so the apply still leaves its caller out.
    let skipped = runtime
        .prepare_apply(
            &preview.import_id,
            all_selection(),
            vec![PortableMacroConflictResolutionRecord::Skip {
                conflict_id: "macro:m1".to_owned(),
            }],
            snapshot,
        )
        .unwrap();
    assert!(
        skipped
            .result
            .warnings
            .iter()
            .any(|warning| warning.code == "MACRO_SKIPPED_MISSING_DEPENDENCY")
    );
}

#[test]
fn changed_macros_affect_their_callers_at_any_depth() {
    let normalized =
        serde_json::from_value::<PortableDataRecord>(normalize(&fixture(23)).unwrap()).unwrap();
    let step = |index: usize| MacroStepDefinition::Macro {
        id: "call".to_owned(),
        disabled: None,
        macro_id: format!("m{index}"),
        call_mode: None,
    };
    let macros = (0..50_000)
        .map(|index| StateMacroRecord {
            execution_mode: None,
            id: format!("m{index}"),
            enabled: true,
            activation_mode: None,
            name: format!("Macro {index}"),
            tags: None,
            role_ids: Vec::new(),
            shortcut_source_scope: MacroShortcutSourceScope::AllExecutionRoles,
            trigger: None,
            repeat: normalized.macros[0].repeat.clone(),
            steps: vec![step(index + 1)],
            created_at: String::new(),
            updated_at: String::new(),
        })
        .collect::<Vec<_>>();

    let affected = macros_affected_by(&macros, &["m49998".to_owned()]);

    assert_eq!(affected.len(), 49_999);
    assert!(!affected.contains(&"m49999".to_owned()));
}

#[test]
fn restoring_an_export_matches_same_named_macros_by_id() {
    let mut runtime = PortableRuntime::default();
    let first = runtime
        .preview(
            &fixture(23),
            "/tmp/import.json".to_owned(),
            empty_snapshot(),
        )
        .unwrap();
    let mut snapshot = runtime
        .prepare_apply(
            &first.import_id,
            all_selection(),
            Vec::new(),
            empty_snapshot(),
        )
        .unwrap()
        .snapshot;
    let mut twin = snapshot.macros[0].clone();
    twin.id = "twin".to_owned();
    twin.steps.push(MacroStepDefinition::Delay {
        id: "second".to_owned(),
        disabled: None,
        ms: 5,
    });
    snapshot.macros.push(twin);
    let exported = export(snapshot.clone(), None, all_selection(), "2.0.0").unwrap();

    let preview = runtime
        .preview(
            &serde_json::to_string(&exported).unwrap(),
            "/tmp/import.json".to_owned(),
            snapshot,
        )
        .unwrap();

    assert!(preview.conflicts.is_empty());
    assert_eq!(preview.operations.macros.unchanged, 2);
    assert_eq!(preview.operations.macros.create, 0);
}
