#[test]
fn a_role_without_its_game_recovers_the_root_path_builtin_game() {
    let mut source = fixture_value(PORTABLE_SCHEMA_VERSION);
    source["games"] = json!([]);
    source["roles"][0]["gameId"] = json!("missing-game");
    source["roles"][0]["launchUrl"] = json!("https://ffcli.ruiwoo.cn");
    let normalized = normalize(&source.to_string()).unwrap();
    let games = normalized["games"].as_array().unwrap();
    assert_eq!(games.len(), 1);
    assert_eq!(games[0]["id"], "builtin-feifei-infinite-universe");
    assert_eq!(games[0]["source"], "builtin");
    assert_eq!(
        normalized["roles"][0]["gameId"],
        "builtin-feifei-infinite-universe"
    );
}

#[test]
fn a_custom_game_never_carries_a_builtin_key_into_apply() {
    let mut source = fixture_value(PORTABLE_SCHEMA_VERSION);
    source["games"][0]["builtinKey"] = json!("flyff-universe");
    let normalized = normalize(&source.to_string()).unwrap();
    assert!(normalized["games"][0].get("builtinKey").is_none());

    let mut target = state_fixture();
    target.games.push(
        serde_json::from_value(json!({
            "id":"builtin-flyff-universe","source":"builtin","builtinKey":"flyff-universe",
            "name":"Flyff Universe","defaultLaunchUrl":"https://universe.flyff.com/play",
            "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
        }))
        .unwrap(),
    );
    source["games"][0]["name"] = json!("Another Game");
    let mut runtime = PortableRuntime::default();
    let preview = runtime
        .preview(
            &source.to_string(),
            "custom.json".to_owned(),
            target.clone(),
        )
        .unwrap();
    let prepared = runtime
        .prepare_apply(&preview.import_id, all_selection(), Vec::new(), target)
        .unwrap();
    let imported = prepared
        .snapshot
        .games
        .iter()
        .find(|game| game.name == "Another Game")
        .unwrap();
    assert_eq!(imported.source, "custom");
    assert!(imported.builtin_key.is_none());
    assert_eq!(
        prepared
            .snapshot
            .games
            .iter()
            .filter(|game| game.id == "builtin-flyff-universe")
            .count(),
        1
    );
}

#[test]
fn legacy_workspace_tab_rects_prefer_the_exact_slot_over_a_role_match() {
    let mut source = fixture_value(18);
    source["roles"] = json!([
        {"id":"r1","gameId":"g1","name":"Role A","launchUrl":"https://example.test/play","notes":""},
        {"id":"r2","gameId":"g1","name":"Role B","launchUrl":"https://example.test/play","notes":""}
    ]);
    source["launchWorkspaces"][0]["template"] = json!("two_columns");
    source["launchWorkspaces"][0]["slots"] = json!([
        {"id":"slot-1","roleId":"r1","rect":{"x":0.0,"y":0.0,"width":0.5,"height":1.0}},
        {"id":"slot-2","roleId":"r2","rect":{"x":0.5,"y":0.0,"width":0.5,"height":1.0}}
    ]);
    source["gameWindows"] = json!([{
        "id":uuid::Uuid::new_v4().to_string(),
        "name":"Legacy window",
        "targetDisplay":{"id":0},
        "placement":{
            "normalBounds":{"x":0,"y":0,"width":1280,"height":720},
            "savedWorkArea":{"x":0,"y":0,"width":1920,"height":1080},
            "presentation":"normal"
        },
        "tabs":[{
            "id":uuid::Uuid::new_v4().to_string(),
            "tabType":"workspace",
            "sourceId":"w1",
            "name":"Legacy workspace",
            "roleSlots":[
                {"slotId":"slot-2","roleId":"r1","rect":{"x":0.6,"y":0.0,"width":0.4,"height":1.0}},
                {"slotId":"slot-1","roleId":"r2","rect":{"x":0.0,"y":0.0,"width":0.6,"height":1.0}}
            ],
            "hidden":false,
            "audioMuted":false
        }]
    }]);
    let normalized = normalize(&source.to_string()).unwrap();
    let slots = normalized["gameWindows"][0]["tabs"][0]["workspaceSlots"]
        .as_array()
        .unwrap();
    assert_eq!(slots[0]["id"], "slot-1");
    assert_eq!(slots[0]["rect"]["width"], 0.6);
    assert_eq!(slots[1]["id"], "slot-2");
    assert_eq!(slots[1]["rect"]["x"], 0.6);
}
