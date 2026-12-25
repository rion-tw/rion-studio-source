fn invoke_json(core: &AppCore, value: Value) -> Value {
    core.invoke(command(value)).unwrap()
}

#[test]
fn deletion_undo_restores_a_role_with_its_references() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = chromium_web_core(platform);
        let game_id = first_game_id(&core);
        let kept = create_role(&core, &game_id, 1);
        let deleted = create_role(&core, &game_id, 2);
        let last = create_role(&core, &game_id, 3);
        invoke_json(&core, json!({"type": "workspaceCreate", "input": {
            "name": "Pair", "template": "two_columns", "slots": [
                {"roleId": kept, "rect": workspace_rect(0, 2)},
                {"roleId": deleted, "rect": workspace_rect(1, 2)}
            ]
        }}));
        invoke_json(&core, json!({"type": "macroCreate", "input": {
            "name": "Heal", "roleIds": [deleted, kept], "enabled": true, "repeatIntervalMs": 1000,
            "steps": [{"type": "key", "code": "KeyA", "label": "A"}]
        }}));
        let collections = ["rolesList", "workspacesList", "macrosList"];
        let read = || collections.map(|name| invoke_json(&core, json!({"type": name})));
        let before = read();

        assert!(matches!(
            core.invoke(command(json!({"type": "deletionUndo"}))),
            Err(CoreError::Domain { code: "DELETION_UNDO_UNAVAILABLE", .. })
        ));
        invoke_json(&core, json!({"type": "roleDelete", "id": deleted}));
        assert_ne!(read(), before);
        // A Role edited after the deletion keeps its newer name.
        invoke_json(&core, json!({"type": "roleUpdate", "id": last, "input": {"name": "Renamed"}}));

        let result = invoke_json(&core, json!({"type": "deletionUndo"}));
        assert_eq!(result["restoredCount"], 1);
        let after = read();
        assert_eq!(after[1], before[1]);
        assert_eq!(after[2], before[2]);
        assert_eq!(after[0][1], before[0][1]);
        assert_eq!(after[0][2]["name"], "Renamed");
        assert!(directory.path().join("roles").join(&deleted).is_dir());
        assert!(core.invoke(command(json!({"type": "deletionUndo"}))).is_err());
    }
}

fn delete_roles(core: &Arc<AppCore>, deletion: Value) {
    drive_async_command(Arc::clone(core), command(deletion), None).0.unwrap();
}

#[test]
fn an_undone_deletion_keeps_the_sign_in_and_survives_a_restart() {
    for platform in ["darwin", "win32"] {
        for bulk in [false, true] {
            let (directory, core) = chromium_web_core(platform);
            let role_id = create_role(&core, &first_game_id(&core), 1);
            let role_directory = directory.path().join("roles").join(&role_id);
            let sign_in = role_directory.join("browser/chromium/Cookies");
            fs::write(&sign_in, b"signed-in").unwrap();
            let evidence = core.role_session_migration(role_id.clone()).unwrap().unwrap();
            delete_roles(&core, if bulk {
                json!({"type": "rolesDelete", "ids": [role_id]})
            } else {
                json!({"type": "roleDelete", "id": role_id})
            });
            assert!(core.role_session_migration(role_id.clone()).unwrap().is_none());

            invoke_json(&core, json!({"type": "deletionUndo"}));
            assert!(core.role_session_migration(role_id.clone()).unwrap().as_ref() == Some(&evidence));
            assert!(core.with_runtime(|runtime| runtime.state.operation_journals()).unwrap().is_empty());
            core.shutdown();
            assert_eq!(fs::read(&sign_in).unwrap(), b"signed-in");

            let restarted = AppCore::create(AppCoreOptions {
                app_version: "2.1.0-test".to_owned(),
                build_commit: None,
                packaged: false,
                platform: platform.to_owned(),
                runtime_contract_version: Some(23),
                user_data_dir: directory.path().to_string_lossy().into_owned(),
            })
            .unwrap();
            assert_eq!(invoke_json(&restarted, json!({"type": "rolesList"}))[0]["id"], json!(role_id));
            assert_eq!(fs::read(&sign_in).unwrap(), b"signed-in");
            restarted.shutdown();
        }
    }
}

#[test]
fn a_newer_deletion_erases_the_previous_role_data_at_the_latest_on_stop() {
    let (directory, core) = chromium_web_core("darwin");
    let game_id = first_game_id(&core);
    let first = create_role(&core, &game_id, 1);
    let second = create_role(&core, &game_id, 2);
    delete_roles(&core, json!({"type": "roleDelete", "id": first}));
    delete_roles(&core, json!({"type": "roleDelete", "id": second}));
    assert!(directory.path().join("roles").join(&second).is_dir());
    invoke_json(&core, json!({"type": "deletionUndo"}));
    core.shutdown();
    assert!(!directory.path().join("roles").join(&first).exists());
    assert!(directory.path().join("roles").join(&second).is_dir());
}

#[test]
fn only_the_latest_deletion_can_be_undone() {
    let (_directory, core) = chromium_web_core("darwin");
    let game_id = first_game_id(&core);
    let first = create_role(&core, &game_id, 1);
    let second = create_role(&core, &game_id, 2);
    invoke_json(&core, json!({"type": "roleDelete", "id": first}));
    invoke_json(&core, json!({"type": "roleDelete", "id": second}));
    invoke_json(&core, json!({"type": "deletionUndo"}));
    let names = invoke_json(&core, json!({"type": "rolesList"}));
    assert_eq!(names.as_array().unwrap().len(), 1);
    assert_eq!(names[0]["id"], json!(second));
}

#[test]
fn an_undo_that_waits_for_room_survives_the_deletion_that_makes_room() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = chromium_web_core(platform);
        let create = |name: &str| {
            invoke_json(&core, json!({"type": "gameWindowCreate", "input": {
                "name": name,
                "targetDisplay": {"id": 1, "name": "Display"},
                "placement": {
                    "normalBounds": {"x": 0, "y": 0, "width": 900, "height": 700},
                    "savedWorkArea": {"x": 0, "y": 0, "width": 1920, "height": 1040},
                    "presentation": "normal"
                }
            }}))["id"].clone()
        };
        let delete = |id: &Value| invoke_json(&core, json!({"type": "gameWindowDelete", "id": id}));
        let undo = |waiting: bool| {
            core.invoke(command(json!({"type": "deletionUndo", "waitingForRoom": waiting})))
                .map_err(|error| error.code().to_owned())
        };
        let names = || {
            invoke_json(&core, json!({"type": "gameWindowsList"}))
                .as_array()
                .unwrap()
                .iter()
                .map(|window| window["name"].as_str().unwrap().to_owned())
                .collect::<std::collections::HashSet<_>>()
        };
        let lost = create("Lost");
        let ids = (1..32).map(|index| create(&format!("Window {index}"))).collect::<Vec<_>>();
        delete(&lost);
        create("Newer");

        assert_eq!(undo(true).unwrap_err(), "DELETION_UNDO_UNAVAILABLE");
        for _ in 0..2 {
            assert_eq!(undo(false).unwrap_err(), "DELETION_UNDO_WINDOW_LIMIT");
        }
        delete(&ids[0]);
        // Undoing the newer deletion takes the room back, and the older one keeps waiting.
        assert_eq!(undo(false).unwrap()["restoredCount"], 1);
        assert_eq!(undo(true).unwrap_err(), "DELETION_UNDO_WINDOW_LIMIT");
        delete(&ids[1]);
        assert_eq!(undo(true).unwrap()["restoredCount"], 1);
        assert_eq!(names().len(), 32);
        assert!(names().contains("Lost") && !names().contains("Window 2"));
        // The deletion that made room is still the latest one.
        assert_eq!(undo(true).unwrap_err(), "DELETION_UNDO_UNAVAILABLE");
        delete(&ids[2]);
        assert_eq!(undo(false).unwrap()["restoredCount"], 1);
        assert!(names().contains("Window 3"));
        core.shutdown();
    }
}

#[test]
fn desktop_preferences_are_validated_device_local_and_persistent() {
    let (_directory, core) = chromium_web_core("win32");
    let get = || invoke_json(&core, json!({"type": "desktopPreferencesGet"}));
    assert_eq!(get(), json!({"systemNotifications": false, "autoUpdateExtensions": false}));
    let saved = json!({
        "systemNotifications": true, "autoUpdateExtensions": true,
        "windowToggleShortcut": "Control+Alt+R", "breakReminderMinutes": 60
    });
    invoke_json(&core, json!({"type": "desktopPreferencesReplace", "preferences": saved}));
    assert_eq!(get(), saved);
    for invalid in [
        json!({"breakReminderMinutes": 14}),
        json!({"windowToggleShortcut": "R"}),
        json!({"windowToggleShortcut": "Shift+R"}),
        json!({"windowToggleShortcut": "Control+Control+R"}),
        json!({"windowToggleShortcut": "Control+Alt+F25"}),
    ] {
        assert!(
            core.invoke(command(json!({"type": "desktopPreferencesReplace", "preferences": invalid})))
                .is_err()
        );
    }
    assert_eq!(get(), saved);
    let snapshot = core.with_runtime(|runtime| runtime.state.snapshot()).unwrap();
    assert!(snapshot.get("desktopPreferences").is_none());
}

#[test]
fn screenshots_are_written_beside_each_other_with_a_safe_name() {
    use base64::Engine as _;
    let (_directory, core) = chromium_web_core("win32");
    let role_id = create_role(&core, &first_game_id(&core), 1);
    invoke_json(&core, json!({"type": "roleUpdate", "id": role_id, "input": {"name": "A/B: C?"}}));
    let pictures = tempfile::tempdir().unwrap();
    let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
    let save = |png: String, directory: &str| {
        core.invoke(command(json!({
            "type": "roleScreenshotSave", "roleId": role_id, "directory": directory, "pngBase64": png
        })))
    };
    let target = pictures.path().to_str().unwrap();
    let png = [PNG_SIGNATURE, b"data"].concat();
    let saved = (0..3).map(|_| save(encode(&png), target).unwrap()).collect::<Vec<_>>();
    let paths = saved
        .iter()
        .map(|record| record["path"].as_str().unwrap().to_owned())
        .collect::<std::collections::HashSet<_>>();
    assert_eq!(paths.len(), 3);
    assert!(saved[0]["fileName"].as_str().unwrap().starts_with("A_B_ C_ "));
    assert!(paths.iter().all(|path| std::fs::read(path).unwrap() == png));
    assert!(save(encode(b"not a png"), target).is_err());
    assert!(save(encode(&png), "relative").is_err());
}

#[test]
fn overlay_timers_belong_to_the_requesting_role() {
    let (_directory, core) = chromium_web_core("darwin");
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let other = create_role(&core, &first_game_id(&core), 2);
    let request = |role_id: &str, value: Value| {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(core.handle_overlay_request(role_id, &value.to_string(), None))
    };
    let started = request(&role_id, json!({"type": "timer-start", "seconds": 300})).unwrap();
    assert_eq!(started.timers.len(), 1);
    assert_eq!(started.timers[0].duration_seconds, 300);
    assert!(request(&other, json!({"type": "list"})).unwrap().timers.is_empty());
    assert!(request(&role_id, json!({"type": "timer-start", "seconds": 1})).is_err());
    let cleared =
        request(&role_id, json!({"type": "timer-clear", "timerId": started.timers[0].id})).unwrap();
    assert!(cleared.timers.is_empty());
}

#[test]
fn added_websites_are_normalized_unique_and_bounded() {
    let (_directory, core) = core_for_platform_contract("win32", 34);
    let save = |shortcuts: Value| {
        core.invoke(command(json!({"type": "desktopPreferencesReplace", "preferences": {
            "systemNotifications": false, "autoUpdateExtensions": false, "webShortcuts": shortcuts
        }})))
    };
    let site = |name: &str, url: &str| json!({"name": name, "url": url});
    let saved = save(json!([site("  攻略站 ", "https://Guide.example")])).unwrap();
    assert_eq!(saved["webShortcuts"], json!([site("攻略站", "https://guide.example/")]));
    for (shortcuts, code) in [
        (json!([site(" ", "https://a.example")]), "WEB_SHORTCUT_INVALID"),
        (json!([site(&"a".repeat(61), "https://a.example")]), "WEB_SHORTCUT_INVALID"),
        (json!([site("a", "javascript:alert(1)")]), "WEB_SHORTCUT_INVALID"),
        (json!([site("a", "https://user:secret@a.example")]), "WEB_SHORTCUT_INVALID"),
        (
            json!([site("a", "https://a.example"), site("b", "https://a.example/")]),
            "WEB_SHORTCUT_DUPLICATE",
        ),
        (
            (0..41).map(|index| site("a", &format!("https://a.example/{index}"))).collect(),
            "WEB_SHORTCUT_LIMIT",
        ),
    ] {
        match save(shortcuts).unwrap_err() {
            CoreError::Domain { code: actual, .. } => assert_eq!(actual, code),
            other => panic!("unexpected error: {other}"),
        }
    }
    assert_eq!(
        invoke_json(&core, json!({"type": "desktopPreferencesGet"}))["webShortcuts"],
        saved["webShortcuts"]
    );
    assert_eq!(save(json!([])).unwrap().get("webShortcuts"), None);
    core.shutdown();
}

#[test]
fn a_role_keeps_its_own_page_settings_beside_the_shared_ones() {
    let (_directory, core) = core_for_platform_contract("win32", 34);
    let role_id = create_role(&core, &first_game_id(&core), 1);
    let effects = json!({
        "enabled": true, "level": "heavy", "dimBrightSkills": true,
        "hideHitEffects": false, "density": 25
    });
    let update = |settings: Value| {
        core.invoke(command(json!({
            "type": "roleUpdate", "id": role_id, "input": {
                "pageSettings": settings,
                "setCoverImageDataUrl": false, "setCoverImageDominantColor": false
            }
        })))
    };
    let fonts = |role_id: Option<&str>| {
        let mut request = json!({"type": "browserFontRuntimePayload"});
        if let Some(role_id) = role_id {
            request["roleId"] = json!(role_id);
        }
        invoke_json(&core, request)["settings"].clone()
    };
    let list = || invoke_json(&core, json!({"type": "rolePageProjectionsList"}));
    assert_eq!(list(), json!([]));
    assert_eq!(fonts(Some(&role_id)), fonts(None));

    let saved = update(json!({"effects": effects, "originalFonts": true})).unwrap();
    assert_eq!(saved["pageSettings"]["effects"], effects);
    assert_eq!(
        list(),
        json!([{"roleId": role_id, "effects": effects, "fullFrameRate": false}])
    );
    assert_eq!(fonts(Some(&role_id))["mode"], json!("default"));
    assert_eq!(fonts(Some(&role_id))["slots"], json!({}));
    assert_eq!(fonts(None)["mode"], json!("custom"));
    assert_eq!(fonts(Some("deleted-role")), fonts(None));

    let mut invalid = effects.clone();
    invalid["density"] = json!(30);
    assert!(update(json!({"effects": invalid})).is_err());
    let saved = update(json!({"originalFonts": false, "fullFrameRate": true})).unwrap();
    assert_eq!(
        saved["pageSettings"],
        json!({"originalFonts": false, "fullFrameRate": true})
    );
    assert_eq!(list(), json!([{"roleId": role_id, "fullFrameRate": true}]));
    assert_eq!(update(json!({})).unwrap().get("pageSettings"), None);
    assert_eq!(list(), json!([]));
    core.shutdown();
}

#[test]
fn background_frame_rate_is_patched_alone_and_only_takes_offered_rates() {
    let (_directory, core) = core_for_platform_contract("win32", 34);
    let read = || invoke_json(&core, json!({"type": "gameBrowserSettingsGet"}));
    let patch = |rate: u32| {
        invoke_json(
            &core,
            json!({"type": "gameBrowserSettingsPatch", "patch": {"backgroundFrameRate": rate}}),
        )
    };
    let before = read();
    assert_eq!(before["backgroundFrameRate"], json!(0));
    let mut expected = before.clone();
    expected["backgroundFrameRate"] = json!(15);
    assert_eq!(patch(15), expected);
    assert_eq!(read(), expected);
    // A rate this version does not offer leaves the pages at full speed.
    assert_eq!(patch(24), before);
    core.shutdown();
}
