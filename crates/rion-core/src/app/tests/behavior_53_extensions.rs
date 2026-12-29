#[test]
fn extension_package_errors_keep_stable_core_codes() {
    use crate::extensions::ExtensionPackageError as Error;

    for (error, expected) in [
        (Error::StoreUnavailable, "EXTENSIONS_STORE_UNAVAILABLE"),
        (Error::PackageTooLarge, "EXTENSIONS_PACKAGE_TOO_LARGE"),
        (Error::UnpackedTooLarge, "EXTENSIONS_UNPACKED_TOO_LARGE"),
        (Error::SignatureInvalid, "EXTENSIONS_SIGNATURE_INVALID"),
        (
            Error::ManifestUnsupported,
            "EXTENSIONS_MANIFEST_UNSUPPORTED",
        ),
        (Error::PackageInvalid, "EXTENSIONS_PACKAGE_FAILED"),
        (Error::Cancelled, "EXTENSIONS_CANCELLED"),
    ] {
        match super::extension_package_core_error(error) {
            CoreError::Domain { code, message } => {
                assert_eq!(code, expected);
                assert!(!message.is_empty());
            }
            other => panic!("unexpected extension error: {other}"),
        }
    }
}

#[test]
fn extension_configuration_is_durable_and_active_leases_are_frozen() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 23);
        let role = create_role(&core, &first_game_id(&core), 1);
        let root = directory.path().join("extensions");
        std::fs::create_dir_all(&root).unwrap();
        let staging = tempfile::tempdir_in(&root).unwrap();
        std::fs::write(staging.path().join("manifest.json"), b"{}").unwrap();
        let operation = uuid::Uuid::new_v4().to_string();
        let id = "a".repeat(32);
        let prepared = crate::model::ExtensionPreparedRecord {
            operation_id: operation.clone(),
            package: crate::model::ExtensionPackageRecord {
                id: id.clone(),
                name: "Fixture".to_owned(),
                version: "1.0".to_owned(),
                description: Some("Fixture description".to_owned()),
                icon_data_url: None,
                size_bytes: Some(2),
                permissions: vec![],
                required_api_permissions: Some(vec![]),
                pages: Some(crate::model::ExtensionPagesRecord {
                    action: true,
                    options: false,
                }),
                sha256: "0".repeat(64),
                directory: staging.path().to_string_lossy().into_owned(),
                enabled_role_ids: vec![],
                apply_to_all_roles: false,
                removed: false,
                imported: false,
                pending_update: None,
                superseded_directories: vec![],
            },
        };
        core.extensions
            .lock()
            .unwrap()
            .prepared
            .insert(operation.clone(), (prepared, staging));
        let installed = core.invoke(command(json!({"type":"extensions","command":{"type":"install","operationId":operation,"roleIds":[role]}}))).unwrap();
        let package_path = installed["snapshot"]["installed"][0]["directory"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(std::path::Path::new(&package_path).is_dir());
        let acquired = core
            .invoke(command(
                json!({"type":"extensions","command":{"type":"acquire","roleId":role}}),
            ))
            .unwrap();
        let lease = acquired["lease"]["leaseId"].as_str().unwrap();
        assert_eq!(acquired["lease"]["extensionIds"], json!([id]));
        let loaded = json!([{"extensionId":id,"status":"loaded"}]);
        let offers_pages = || core.role_has_extension_pages(&role).unwrap();
        assert!(!offers_pages());
        assert!(core.invoke(command(json!({"type":"extensions","command":{"type":"complete","roleId":role,"leaseId":"stale","status":"loaded","outcomes":loaded}}))).is_err());
        core.invoke(command(json!({"type":"extensions","command":{"type":"complete","roleId":role,"leaseId":lease,"status":"loaded","outcomes":loaded}}))).unwrap();
        assert!(offers_pages());
        assert!(!core.role_has_extension_pages("another-role").unwrap());
        let configured = core
            .invoke(command(
                json!({"type":"extensions","command":{"type":"configure","id":id,"roleIds":[]}}),
            ))
            .unwrap();
        assert_eq!(
            configured["snapshot"]["installed"][0]["enabledRoleIds"],
            json!([])
        );
        assert_eq!(
            configured["snapshot"]["roles"][0]["extensionIds"],
            json!([id])
        );
        let removed = core
            .invoke(command(
                json!({"type":"extensions","command":{"type":"remove","id":id}}),
            ))
            .unwrap();
        assert_eq!(removed["snapshot"]["installed"][0]["removed"], true);
        assert!(std::path::Path::new(&package_path).is_dir());
        let released = core.invoke(command(json!({"type":"extensions","command":{"type":"release","roleId":role,"leaseId":lease}}))).unwrap();
        assert!(!offers_pages());
        assert_eq!(released["snapshot"]["installed"], json!([]));
        assert!(!std::path::Path::new(&package_path).exists());
        let scalar = core
            .with_runtime(|r| r.state.read_scalar("extensions".to_owned()))
            .unwrap()
            .unwrap();
        assert_eq!(scalar["roles"], json!([]));
        assert_eq!(scalar["installed"], json!([]));
        core.shutdown();
    }
}

#[test]
fn extensions_are_unavailable_in_the_stable_shell() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform_contract(platform, 22);
        let error = core
            .invoke(command(
                json!({"type":"extensions","command":{"type":"snapshot"}}),
            ))
            .unwrap_err();
        assert!(error.to_string().contains("Chromium"));
        core.shutdown();
    }
}

/// Seeds installed packages enabled for `role` without a store download.
fn seed_extension_packages(core: &AppCore, directory: &std::path::Path, role: &str, ids: &[String]) {
    let installed: Vec<Value> = ids
        .iter()
        .map(|id| {
            json!({
                "id": id, "name": "Fixture", "version": "1", "permissions": [],
                "requiredApiPermissions": [], "sha256": "0".repeat(64),
                "directory": directory.join("extensions").join(id),
                "enabledRoleIds": [role], "removed": false
            })
        })
        .collect();
    core.with_runtime(|r| {
        r.state.replace_scalar(
            "extensions".to_owned(),
            json!({ "revision": 1, "roles": [], "installed": installed }),
        )
    })
    .unwrap();
}

#[test]
fn an_extension_whose_directory_is_already_gone_can_still_be_removed() {
    let (directory, core) = core_for_platform_contract("darwin", 23);
    let role = create_role(&core, &first_game_id(&core), 1);
    let managed = directory.path().join("extensions");
    std::fs::create_dir_all(&managed).unwrap();
    let id = "a".repeat(32);
    seed_extension_packages(&core, directory.path(), &role, std::slice::from_ref(&id));
    let removed = core
        .invoke(command(
            json!({"type":"extensions","command":{"type":"remove","id":id}}),
        ))
        .unwrap();
    assert_eq!(removed["snapshot"]["installed"], json!([]));

    // A missing leaf is no way around the containment proof.
    for outside in ["missing/child", "../missing", ".."] {
        let path = managed.join(outside).to_string_lossy().into_owned();
        assert!(
            crate::extensions::managed_package_directory(directory.path(), &path).is_err(),
            "{outside}"
        );
    }
    core.shutdown();
}

#[test]
fn extension_runtime_accepts_only_declared_terminal_statuses() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 34);
        let role = create_role(&core, &first_game_id(&core), 1);
        let id = "a".repeat(32);
        seed_extension_packages(&core, directory.path(), &role, std::slice::from_ref(&id));
        let invoke =
            |input: Value| core.invoke(command(json!({"type":"extensions","command":input})));
        for status in ["loaded", "degraded", "failed", "indeterminate"] {
            let acquired = invoke(json!({"type":"acquire","roleId":role})).unwrap();
            let lease = acquired["lease"]["leaseId"].as_str().unwrap();
            assert_eq!(acquired["lease"]["outcomes"], json!([]));
            let outcomes = json!([{"extensionId":id,"status":status}]);
            let completed = invoke(json!({
                "type":"complete","roleId":role,"leaseId":lease,"status":status,"outcomes":outcomes
            }))
            .unwrap();
            assert_eq!(completed["snapshot"]["roles"][0]["status"], status);
            assert_eq!(completed["snapshot"]["roles"][0]["outcomes"], outcomes);
            invoke(json!({"type":"release","roleId":role,"leaseId":lease})).unwrap();
        }
        let acquired = invoke(json!({"type":"acquire","roleId":role})).unwrap();
        assert!(invoke(json!({
            "type":"complete",
            "roleId":role,
            "leaseId":acquired["lease"]["leaseId"],
            "status":"timed-out",
            "outcomes":[{"extensionId":id,"status":"timed-out"}]
        }))
        .is_err());
        core.shutdown();
    }
}

#[test]
fn extension_outcomes_keep_a_healthy_package_healthy_beside_a_degraded_one() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 34);
        let role = create_role(&core, &first_game_id(&core), 1);
        let healthy = "a".repeat(32);
        let blocked = "b".repeat(32);
        seed_extension_packages(
            &core,
            directory.path(),
            &role,
            &[healthy.clone(), blocked.clone()],
        );
        let invoke =
            |input: Value| core.invoke(command(json!({"type":"extensions","command":input})));
        let outcome = |id: &str, status: &str| json!({"extensionId":id,"status":status});
        let complete = |lease: &Value, status: &str, outcomes: Value| {
            invoke(json!({
                "type":"complete","roleId":role,"leaseId":lease,"status":status,"outcomes":outcomes
            }))
        };

        // A fatal-permission package degrades only itself.
        let acquired = invoke(json!({"type":"acquire","roleId":role})).unwrap();
        let lease = acquired["lease"]["leaseId"].clone();
        assert_eq!(acquired["lease"]["extensionIds"], json!([healthy, blocked]));
        let degraded = json!([outcome(&healthy, "loaded"), outcome(&blocked, "degraded")]);
        let completed = complete(&lease, "degraded", degraded.clone()).unwrap();
        assert_eq!(completed["snapshot"]["roles"][0]["status"], "degraded");
        assert_eq!(completed["snapshot"]["roles"][0]["outcomes"], degraded);
        invoke(json!({"type":"release","roleId":role,"leaseId":lease})).unwrap();

        // An attributed failure stops the Role without relabelling the package that loaded.
        let acquired = invoke(json!({"type":"acquire","roleId":role})).unwrap();
        let lease = acquired["lease"]["leaseId"].clone();
        let stopped = json!([outcome(&healthy, "loaded"), outcome(&blocked, "indeterminate")]);
        let completed = complete(&lease, "indeterminate", stopped.clone()).unwrap();
        assert_eq!(completed["snapshot"]["roles"][0]["outcomes"], stopped);
        invoke(json!({"type":"release","roleId":role,"leaseId":lease})).unwrap();

        let acquired = invoke(json!({"type":"acquire","roleId":role})).unwrap();
        let lease = acquired["lease"]["leaseId"].clone();
        for (status, outcomes) in [
            ("degraded", json!([outcome(&blocked, "degraded")])),
            ("loaded", json!([outcome(&healthy, "loaded"), outcome(&blocked, "degraded")])),
            ("degraded", json!([outcome(&healthy, "loaded"), outcome(&blocked, "loaded")])),
            ("degraded", json!([outcome(&healthy, "loaded"), outcome(&blocked, "failed")])),
            ("failed", json!([outcome(&healthy, "indeterminate")])),
            ("failed", json!([outcome(&healthy, "loaded"), outcome(&healthy, "loaded")])),
            ("failed", json!([outcome(&"c".repeat(32), "failed")])),
            ("failed", json!([outcome(&healthy, "loaded"), outcome(&blocked, "timed-out")])),
        ] {
            assert!(
                complete(&lease, status, outcomes.clone()).is_err(),
                "{status} {outcomes}"
            );
        }
        let snapshot = invoke(json!({"type":"snapshot"})).unwrap()["snapshot"].clone();
        assert_eq!(snapshot["roles"][0]["status"], "loading");
        assert_eq!(snapshot["roles"][0]["outcomes"], json!([]));
        invoke(json!({"type":"release","roleId":role,"leaseId":lease})).unwrap();
        core.shutdown();
    }
}

#[test]
fn extension_snapshot_reads_a_role_record_written_before_per_package_outcomes() {
    for platform in ["darwin", "win32"] {
        let (_directory, core) = core_for_platform_contract(platform, 34);
        core.with_runtime(|r| {
            r.state.replace_scalar(
                "extensions".to_owned(),
                json!({ "revision": 4, "installed": [], "roles": [{
                    "roleId": "legacy", "leaseId": "lease", "extensionIds": [], "status": "loaded"
                }] }),
            )
        })
        .unwrap();
        let snapshot = core
            .invoke(command(
                json!({"type":"extensions","command":{"type":"snapshot"}}),
            ))
            .unwrap()["snapshot"]
            .clone();
        assert_eq!(snapshot["revision"], 4);
        assert_eq!(snapshot["roles"], json!([]));
        core.shutdown();
    }
}

#[test]
fn extension_all_roles_survives_restart_and_applies_to_future_leases() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 23);
        let role = create_role(&core, &first_game_id(&core), 1);
        // Read a pre-feature catalogue to prove the additive field defaults to false.
        let id = "b".repeat(32);
        core.with_runtime(|r| r.state.replace_scalar("extensions".to_owned(), json!({
            "revision": 1, "roles": [], "installed": [{ "id": id, "name": "Legacy", "version": "1",
            "permissions": [], "sha256": "0".repeat(64), "directory": directory.path().join("extensions").join("fixture"),
            "enabledRoleIds": [role], "removed": false }]
        }))).unwrap();
        let invoke =
            |input: Value| core.invoke(command(json!({"type":"extensions","command": input})));
        assert_eq!(
            invoke(json!({"type":"snapshot"})).unwrap()["snapshot"]["installed"][0]["applyToAllRoles"],
            false
        );
        let active = invoke(json!({"type":"acquire","roleId":role})).unwrap();
        let all = invoke(
            json!({"type":"configure","id":id,"roleIds":["ignored"],"applyToAllRoles":true}),
        )
        .unwrap();
        assert_eq!(all["snapshot"]["installed"][0]["enabledRoleIds"], json!([]));
        assert_eq!(all["snapshot"]["installed"][0]["applyToAllRoles"], true);
        assert!(
            invoke(
                json!({"type":"configure","id":id,"roleIds":["missing"],"applyToAllRoles":false})
            )
            .is_err()
        );
        assert!(
            invoke(
                json!({"type":"configure","id":id,"roleIds":[role,role],"applyToAllRoles":false})
            )
            .is_err()
        );
        assert_eq!(
            invoke(json!({"type":"snapshot"})).unwrap()["snapshot"]["installed"][0]["applyToAllRoles"],
            true
        );
        let connection = rusqlite::Connection::open(&core.database_paths.state).unwrap();
        connection.execute_batch("CREATE TRIGGER reject_extension_write BEFORE INSERT ON settings WHEN NEW.key='extensions' BEGIN SELECT RAISE(ABORT, 'fixture rejects extension persistence'); END;").unwrap();
        assert!(invoke(json!({"type":"configure","id":id,"roleIds":[]})).is_err());
        assert_eq!(
            invoke(json!({"type":"snapshot"})).unwrap()["snapshot"]["installed"][0]["applyToAllRoles"],
            true
        );
        connection
            .execute_batch("DROP TRIGGER reject_extension_write")
            .unwrap();
        drop(connection);
        assert_eq!(
            all["snapshot"]["roles"][0]["leaseId"],
            active["lease"]["leaseId"]
        );
        core.shutdown();
        let restored = AppCore::create(AppCoreOptions {
            app_version: "2.1.0-test".to_owned(),
            build_commit: None,
            packaged: false,
            platform: platform.to_owned(),
            runtime_contract_version: Some(23),
            user_data_dir: directory.path().to_string_lossy().into_owned(),
        })
        .unwrap();
        let future = create_role(&restored, &first_game_id(&restored), 2);
        let invoke =
            |input: Value| restored.invoke(command(json!({"type":"extensions","command":input})));
        let acquired = invoke(json!({"type":"acquire","roleId":future})).unwrap();
        assert_eq!(acquired["lease"]["extensionIds"], json!([id]));
        let selected = invoke(json!({"type":"configure","id":id,"roleIds":[role]})).unwrap();
        assert_eq!(
            selected["snapshot"]["installed"][0]["applyToAllRoles"],
            false
        );
        assert_eq!(
            selected["snapshot"]["roles"][0]["extensionIds"],
            json!([id])
        );
        invoke(json!({"type":"release","roleId":future,"leaseId":acquired["lease"]["leaseId"]}))
            .unwrap();
        assert_eq!(
            invoke(json!({"type":"acquire","roleId":future})).unwrap()["lease"]["extensionIds"],
            json!([])
        );
        invoke(json!({"type":"configure","id":id,"roleIds":[],"applyToAllRoles":true})).unwrap();
        let held = invoke(json!({"type":"acquire","roleId":role})).unwrap();
        let removed = invoke(json!({"type":"remove","id":id})).unwrap();
        assert_eq!(
            removed["snapshot"]["installed"][0]["applyToAllRoles"],
            false
        );
        assert_eq!(held["lease"]["extensionIds"], json!([id]));
        let later = create_role(&restored, &first_game_id(&restored), 3);
        assert_eq!(
            invoke(json!({"type":"acquire","roleId":later})).unwrap()["lease"]["extensionIds"],
            json!([])
        );
        restored.shutdown();
    }
}

#[test]
fn extension_metadata_is_backfilled_once_without_blocking_unreadable_legacy_records() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 23);
        let valid_id = "c".repeat(32);
        let invalid_id = "d".repeat(32);
        let unreadable_id = "e".repeat(32);
        let extensions_root = directory.path().join("extensions");
        let valid_directory = extensions_root.join(format!("{valid_id}-legacy"));
        std::fs::create_dir_all(&valid_directory).unwrap();
        std::fs::write(valid_directory.join("icon.png"), b"legacy-icon").unwrap();
        std::fs::write(
            valid_directory.join("manifest.json"),
            br#"{"manifest_version":3,"name":"Legacy","description":"Recovered description","version":"1","icons":{"48":"icon.png"}}"#,
        )
        .unwrap();
        let outside_directory = directory.path().join("outside-extension");
        std::fs::create_dir_all(&outside_directory).unwrap();
        std::fs::write(outside_directory.join("manifest.json"), b"{}").unwrap();
        let unreadable_directory = extensions_root.join(format!("{unreadable_id}-legacy"));
        std::fs::create_dir_all(unreadable_directory.join("manifest.json")).unwrap();
        core.with_runtime(|runtime| {
            runtime.state.replace_scalar(
                "extensions".to_owned(),
                json!({
                    "revision": 7,
                    "roles": [],
                    "installed": [
                        {
                            "id": valid_id,
                            "name": "Legacy",
                            "version": "1",
                            "permissions": [],
                            "sha256": "0".repeat(64),
                            "directory": valid_directory,
                            "enabledRoleIds": [],
                            "applyToAllRoles": false,
                            "removed": false
                        },
                        {
                            "id": invalid_id,
                            "name": "Unreadable",
                            "version": "1",
                            "permissions": [],
                            "sha256": "1".repeat(64),
                            "directory": outside_directory,
                            "enabledRoleIds": [],
                            "applyToAllRoles": false,
                            "removed": false
                        },
                        {
                            "id": unreadable_id,
                            "name": "Unreadable metadata",
                            "version": "1",
                            "permissions": [],
                            "sha256": "2".repeat(64),
                            "directory": unreadable_directory,
                            "enabledRoleIds": [],
                            "applyToAllRoles": false,
                            "removed": false
                        }
                    ]
                }),
            )
        })
        .unwrap();
        core.shutdown();

        let create = || {
            AppCore::create(AppCoreOptions {
                app_version: "2.1.0-test".to_owned(),
                build_commit: None,
                packaged: false,
                platform: platform.to_owned(),
                runtime_contract_version: Some(23),
                user_data_dir: directory.path().to_string_lossy().into_owned(),
            })
            .unwrap()
        };
        let restored = create();
        let snapshot = restored
            .invoke(command(
                json!({"type":"extensions","command":{"type":"snapshot"}}),
            ))
            .unwrap()["snapshot"]
            .clone();
        assert_eq!(snapshot["revision"], 8);
        let valid = snapshot["installed"]
            .as_array()
            .unwrap()
            .iter()
            .find(|package| package["id"] == valid_id)
            .unwrap();
        assert_eq!(valid["description"], "Recovered description");
        assert_eq!(
            valid["iconDataUrl"],
            format!(
                "data:image/png;base64,{}",
                base64::Engine::encode(&base64::engine::general_purpose::STANDARD, b"legacy-icon")
            )
        );
        assert!(valid["sizeBytes"].as_u64().is_some_and(|size| size > 0));
        assert_eq!(valid["requiredApiPermissions"], json!([]));
        let invalid = snapshot["installed"]
            .as_array()
            .unwrap()
            .iter()
            .find(|package| package["id"] == invalid_id)
            .unwrap();
        assert!(invalid.get("description").is_none());
        assert!(invalid.get("sizeBytes").is_none());
        assert!(invalid.get("requiredApiPermissions").is_none());
        let unreadable = snapshot["installed"]
            .as_array()
            .unwrap()
            .iter()
            .find(|package| package["id"] == unreadable_id)
            .unwrap();
        assert!(unreadable.get("description").is_none());
        assert!(unreadable.get("sizeBytes").is_none());
        assert!(unreadable.get("requiredApiPermissions").is_none());
        restored.shutdown();

        let restarted = create();
        let revision = restarted
            .invoke(command(
                json!({"type":"extensions","command":{"type":"snapshot"}}),
            ))
            .unwrap()["snapshot"]["revision"]
            .clone();
        assert_eq!(revision, 8);
        restarted.shutdown();
    }
}

#[test]
fn extension_permission_backfill_preserves_complete_catalogue_and_is_durable() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 23);
        let package_directory = directory.path().join("extensions").join("permissions-fixture");
        std::fs::create_dir_all(&package_directory).unwrap();
        std::fs::write(package_directory.join("manifest.json"), br#"{
            "manifest_version":3,"name":"Fixture","version":"1",
            "permissions":["storage"],"optional_permissions":["management"]
        }"#).unwrap();
        let mut package = json!({
            "id": "f".repeat(32), "name": "Fixture", "version": "1",
            "description": "Complete", "sizeBytes": 123,
            "permissions": ["management", "storage"], "sha256": "0".repeat(64),
            "directory": package_directory, "enabledRoleIds": ["saved-role"],
            "applyToAllRoles": true, "removed": false
        });
        core.with_runtime(|runtime| runtime.state.replace_scalar("extensions".to_owned(), json!({
            "revision": 10, "roles": [], "installed": [package]
        }))).unwrap();
        core.shutdown();
        let create = || AppCore::create(AppCoreOptions {
            app_version: "2.1.0-test".to_owned(), build_commit: None, packaged: false,
            platform: platform.to_owned(), runtime_contract_version: Some(23),
            user_data_dir: directory.path().to_string_lossy().into_owned(),
        }).unwrap();
        let restored = create();
        let snapshot = restored.invoke(command(json!({
            "type":"extensions", "command":{"type":"snapshot"}
        }))).unwrap()["snapshot"].clone();
        package["requiredApiPermissions"] = json!(["storage"]);
        package["pages"] = json!({"action": false, "options": false});
        assert_eq!(snapshot["installed"], json!([package]));
        assert_eq!(snapshot["revision"], 11);
        restored.shutdown();
        // Completed classification is not inferred again from mutable files.
        std::fs::remove_file(package_directory.join("manifest.json")).unwrap();
        let restarted = create();
        let after = restarted.invoke(command(json!({
            "type":"extensions", "command":{"type":"snapshot"}
        }))).unwrap()["snapshot"].clone();
        assert_eq!(after, snapshot);
        restarted.shutdown();
    }
}

#[test]
fn extension_cancellation_tombstones_are_consumed_and_stale_cancels_stay_accepted() {
    let (_directory, core) = core_for_platform_contract("darwin", 23);
    let cancel = |operation_id: &str| {
        core.extensions_command(crate::model::ExtensionCommand::Cancel {
            operation_id: operation_id.to_owned(),
        })
    };
    // The renderer cancels stale and already-terminal operation IDs on teardown.
    for _ in 0..300 {
        cancel(&uuid::Uuid::new_v4().to_string()).unwrap();
    }
    assert!(core.extensions.lock().unwrap().cancelled.len() <= 256);

    let early = uuid::Uuid::new_v4().to_string();
    cancel(&early).unwrap();
    let error = core
        .extensions_command(crate::model::ExtensionCommand::Prepare {
            id: "a".repeat(32),
            operation_id: early.clone(),
        })
        .unwrap_err();
    assert_eq!(error.code(), "EXTENSIONS_CANCELLED");
    assert!(!core.extensions.lock().unwrap().cancelled.contains(&early));
    core.shutdown();
}

type FetchedExtension = (crate::model::ExtensionPreparedRecord, tempfile::TempDir);

/// A signed-package stand-in: `version` with `permissions`, unpacked in staging.
fn fetched_extension(
    root: &std::path::Path,
    id: &str,
    version: &str,
    permissions: &[&str],
) -> FetchedExtension {
    let staging = tempfile::tempdir_in(root.join("extensions")).unwrap();
    std::fs::write(staging.path().join("version"), version).unwrap();
    let package = serde_json::from_value(json!({
        "id": id, "name": "Fixture", "version": version, "permissions": permissions,
        "requiredApiPermissions": [], "sha256": "1".repeat(64),
        "directory": staging.path(), "enabledRoleIds": [], "removed": false
    }))
    .unwrap();
    let operation_id = uuid::Uuid::new_v4().to_string();
    (crate::model::ExtensionPreparedRecord { operation_id, package }, staging)
}

fn update_operation() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[test]
fn extension_updates_replace_the_package_after_running_roles_release_it() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 34);
        let role = create_role(&core, &first_game_id(&core), 1);
        let ids = ["a".repeat(32), "b".repeat(32), "c".repeat(32)];
        seed_extension_packages(&core, directory.path(), &role, &ids);
        for id in &ids {
            std::fs::create_dir_all(directory.path().join("extensions").join(id)).unwrap();
        }
        let invoke =
            |input: Value| core.invoke(command(json!({"type":"extensions","command":input})));
        let old = directory.path().join("extensions").join(&ids[0]);
        let lease = invoke(json!({"type":"acquire","roleId":role})).unwrap()["lease"].clone();
        let result = core
            .update_extensions_from(&update_operation(), None, |package, _| {
                match package.id.as_bytes()[0] {
                    b'a' => Ok(Some(fetched_extension(directory.path(), &package.id, "1.1", &[]))),
                    b'b' => Ok(None),
                    _ => Err(crate::extensions::ExtensionPackageError::StoreUnavailable),
                }
            })
            .unwrap();
        // One unavailable package does not hold back the others.
        assert_eq!(
            result["update"],
            json!({ "updatedIds": [ids[0]], "waitingIds": [], "failedIds": [ids[2]] })
        );
        let updated = result["snapshot"]["installed"][0].clone();
        assert_eq!(updated["version"], "1.1");
        assert_eq!(updated["enabledRoleIds"], json!([role]));
        assert_eq!(updated["supersededDirectories"], json!([old]));
        let installed = std::path::PathBuf::from(updated["directory"].as_str().unwrap());
        assert_eq!(std::fs::read(installed.join("version")).unwrap(), b"1.1");
        assert!(old.is_dir(), "the running role still uses the old version");
        assert_eq!(result["snapshot"]["installed"][1]["version"], "1");

        let released = invoke(json!({
            "type":"release","roleId":role,"leaseId":lease["leaseId"]
        }))
        .unwrap();
        assert!(!old.exists());
        assert!(installed.is_dir());
        assert_eq!(released["snapshot"]["installed"][0].get("supersededDirectories"), None);
        let durable = core
            .with_runtime(|r| r.state.read_scalar("extensions".to_owned()))
            .unwrap()
            .unwrap();
        assert_eq!(durable["installed"][0]["version"], "1.1");
        assert_eq!(durable["revision"], released["snapshot"]["revision"]);
        core.shutdown();
    }
}

#[test]
fn extension_updates_that_ask_for_more_access_wait_for_that_exact_approval() {
    let (directory, core) = core_for_platform_contract("darwin", 34);
    let role = create_role(&core, &first_game_id(&core), 1);
    let id = "a".repeat(32);
    seed_extension_packages(&core, directory.path(), &role, std::slice::from_ref(&id));
    std::fs::create_dir_all(directory.path().join("extensions").join(&id)).unwrap();
    let update = |approved: Option<&str>, version: &str, permissions: &[&str]| {
        core.update_extensions_from(&update_operation(), approved, |package, _| {
            Ok(Some(fetched_extension(directory.path(), &package.id, version, permissions)))
        })
        .unwrap()
    };
    // Approval without a shown request grants nothing.
    let waiting = update(Some(&id), "2", &["cookies"]);
    assert_eq!(waiting["update"]["waitingIds"], json!([id]));
    let package = &waiting["snapshot"]["installed"][0];
    assert_eq!(package["version"], "1");
    assert_eq!(
        package["pendingUpdate"],
        json!({ "version": "2", "addedPermissions": ["cookies"] })
    );
    // The store moved on and asks for even more than was shown.
    let more = update(Some(&id), "3", &["cookies", "history"]);
    assert_eq!(more["update"]["waitingIds"], json!([id]));
    assert_eq!(update(None, "3", &["cookies", "history"])["update"]["updatedIds"], json!([]));
    let approved = update(Some(&id), "3", &["cookies", "history"]);
    assert_eq!(approved["update"]["updatedIds"], json!([id]));
    let package = &approved["snapshot"]["installed"][0];
    assert_eq!(package["version"], "3");
    assert_eq!(package.get("pendingUpdate"), None);
    // An older or equal package never replaces the installed one.
    assert_eq!(
        update(None, "3", &[])["update"],
        json!({ "updatedIds": [], "waitingIds": [], "failedIds": [] })
    );
    core.shutdown();
}

#[test]
fn extension_updates_run_one_at_a_time_and_stop_when_cancelled() {
    let (directory, core) = core_for_platform_contract("win32", 34);
    let role = create_role(&core, &first_game_id(&core), 1);
    let id = "a".repeat(32);
    seed_extension_packages(&core, directory.path(), &role, std::slice::from_ref(&id));
    std::fs::create_dir_all(directory.path().join("extensions")).unwrap();
    let operation = update_operation();
    let error = core
        .update_extensions_from(&operation, None, |package, _| {
            let nested = core.update_extensions(&update_operation(), None).unwrap_err();
            assert!(matches!(
                nested,
                CoreError::Domain { code: "EXTENSIONS_UPDATE_RUNNING", .. }
            ));
            core.invoke(command(json!({
                "type":"extensions","command":{"type":"cancel","operationId":operation}
            })))
            .unwrap();
            Ok(Some(fetched_extension(directory.path(), &package.id, "2", &[])))
        })
        .unwrap_err();
    assert!(matches!(error, CoreError::Domain { code: "EXTENSIONS_CANCELLED", .. }));
    let runtime = core.extensions.lock().unwrap();
    assert!(!runtime.updating && runtime.downloads.is_empty());
    assert_eq!(core.extensions_snapshot(&runtime).unwrap().installed[0].version, "1");
    drop(runtime);
    core.shutdown();
}

/// Writes a ZIP package without a manifest key, as a person would make it.
fn extension_zip(directory: &std::path::Path, name: &str, version: &str) -> std::path::PathBuf {
    use std::io::Write;
    let path = directory.join(format!("{name}-{version}.zip"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    zip.start_file("manifest.json", zip::write::SimpleFileOptions::default())
        .unwrap();
    zip.write_all(
        &serde_json::to_vec(&json!({"manifest_version": 3, "name": name, "version": version}))
            .unwrap(),
    )
    .unwrap();
    zip.finish().unwrap();
    path
}

#[test]
fn an_imported_extension_is_replaced_by_its_next_file_and_never_by_the_store() {
    for platform in ["darwin", "win32"] {
        let (directory, core) = core_for_platform_contract(platform, 34);
        let role = create_role(&core, &first_game_id(&core), 1);
        let files = tempfile::tempdir().unwrap();
        let invoke =
            |input: Value| core.invoke(command(json!({"type":"extensions","command":input})));
        let import = |version: &str| {
            let operation = update_operation();
            let path = extension_zip(files.path(), "Mine", version);
            invoke(json!({"type":"import","path":path,"operationId":operation}))
                .map(|result| (operation, result["prepared"]["package"].clone()))
        };

        let (operation, package) = import("2.0").unwrap();
        assert_eq!(package["imported"], true);
        assert_eq!(package["enabledRoleIds"], json!([]));
        let installed = invoke(json!({"type":"install","operationId":operation,"roleIds":[role]}))
            .unwrap()["snapshot"]["installed"][0]
            .clone();
        let old = std::path::PathBuf::from(installed["directory"].as_str().unwrap());
        assert!(old.starts_with(directory.path().join("extensions")));

        // The store is never asked about a package that did not come from it.
        let update = core
            .update_extensions_from(&update_operation(), None, |_, _| panic!("asked the store"))
            .unwrap();
        assert_eq!(update["update"]["failedIds"], json!([]));

        // An older file is accepted too: the person chose it.
        let lease = invoke(json!({"type":"acquire","roleId":role})).unwrap()["lease"].clone();
        let (operation, package) = import("1.0").unwrap();
        assert_eq!(package["id"], installed["id"]);
        assert_eq!(package["enabledRoleIds"], json!([role]));
        let replaced = invoke(json!({"type":"install","operationId":operation,"roleIds":[role]}))
            .unwrap()["snapshot"]["installed"]
            .clone();
        assert_eq!(replaced.as_array().unwrap().len(), 1);
        assert_eq!(replaced[0]["version"], "1.0");
        assert!(old.is_dir(), "a running role still uses the earlier files");
        invoke(json!({"type":"release","roleId":role,"leaseId":lease["leaseId"]})).unwrap();
        assert!(!old.exists());
        assert!(std::path::Path::new(replaced[0]["directory"].as_str().unwrap()).is_dir());

        // Neither a pending removal nor a store package is overwritten.
        invoke(json!({"type":"acquire","roleId":role})).unwrap();
        invoke(json!({"type":"remove","id":installed["id"]})).unwrap();
        assert_eq!(import("3.0").unwrap_err().code(), "EXTENSIONS_IMPORT_CONFLICT");
        let id = installed["id"].as_str().unwrap().to_owned();
        seed_extension_packages(&core, directory.path(), &role, &[id]);
        assert_eq!(import("3.0").unwrap_err().code(), "EXTENSIONS_IMPORT_CONFLICT");
        assert!(core.extensions.lock().unwrap().prepared.is_empty());
        core.shutdown();
    }
}
