#[test]
fn startup_cleanup_warning_uses_capture_persistence_and_event_publication() {
    let (_directory, core) = core();
    let receiver = core.subscribe().unwrap();
    core.capture_retired_local_storage_cleanup_warning(2)
        .unwrap();

    let page = core
        .invoke(command(json!({
            "type": "logsQuery",
            "query": { "limit": 100 }
        })))
        .unwrap();
    let warning = page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| {
            entry["event"] == "storage.retired-local-storage-replay-cleanup-failed"
        })
        .unwrap();
    assert_eq!(warning["context"]["errorCount"], 2);

    let mut published = false;
    for _ in 0..16 {
        let events = receiver.recv_timeout(Duration::from_secs(2)).unwrap();
        published |= events.iter().any(|event| matches!(
            event,
            CoreEvent::LogEntriesCaptured { entries }
                if entries.iter().any(|entry|
                    entry.event == "storage.retired-local-storage-replay-cleanup-failed")
        ));
        if published {
            break;
        }
    }
    assert!(published);
}

#[test]
fn logs_clear_bypasses_level_filter_and_publishes_its_audit_entry() {
    let (_directory, core) = core();
    core.invoke(CoreCommand::LogsSetLevel {
        level: LogLevel::Error,
    })
    .unwrap();
    core.invoke(CoreCommand::LogsCapture {
        entries: vec![LogCaptureRecord {
            level: LogLevel::Error,
            source: crate::model::LogSource::Main,
            event: "before_clear".to_owned(),
            message: "Failure before clear.".to_owned(),
            context_raw_json: None,
            error: None,
        }],
    })
    .unwrap();
    let receiver = core.subscribe().unwrap();

    assert_eq!(core.invoke(CoreCommand::LogsClear).unwrap(), json!({ "cleared": true }));
    let page = core
        .invoke(command(json!({
            "type": "logsQuery",
            "query": { "limit": 100 }
        })))
        .unwrap();
    let entries = page["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["event"], "logs_cleared");
    assert_eq!(entries[0]["level"], "info");
    assert_eq!(entries[0]["applicationVersion"], "2.1.0-test");
    assert_eq!(entries[0]["packaged"], false);

    let mut events = Vec::new();
    for _ in 0..16 {
        events.extend(receiver.recv_timeout(Duration::from_secs(2)).unwrap());
        if events.iter().any(|event| matches!(
            event,
            CoreEvent::LogEntriesCaptured { entries }
                if entries.len() == 1 && entries[0].event == "logs_cleared"
        )) {
            break;
        }
    }
    assert!(events.iter().any(|event| matches!(
        event,
        CoreEvent::LogEntriesCaptured { entries }
            if entries.len() == 1 && entries[0].event == "logs_cleared"
    )));
    assert!(events.iter().any(|event| matches!(event, CoreEvent::LogsChanged)));
}

#[test]
fn log_level_change_is_audited_and_debug_status_proves_debug_capture() {
    let (_directory, core) = core();
    core.invoke(CoreCommand::LogsSetLevel {
        level: LogLevel::Debug,
    })
    .unwrap();
    core.invoke(CoreCommand::LogsCapture {
        entries: vec![LogCaptureRecord {
            level: LogLevel::Debug,
            source: crate::model::LogSource::Macro,
            event: "trusted_input_terminal".to_owned(),
            message: "Trusted input reached a terminal outcome.".to_owned(),
            context_raw_json: Some(r#"{"applicationPath":"cdp"}"#.to_owned()),
            error: None,
        }],
    })
    .unwrap();

    let page = core
        .invoke(command(json!({
            "type": "logsQuery",
            "query": { "limit": 100 }
        })))
        .unwrap();
    let entries = page["entries"].as_array().unwrap();
    let audit = entries
        .iter()
        .find(|entry| entry["event"] == "log_level_changed")
        .unwrap();
    assert_eq!(audit["context"]["previousLevel"], "debug");
    assert_eq!(audit["context"]["newLevel"], "debug");

    let status = core.invoke(CoreCommand::LogsStatus).unwrap();
    assert_eq!(status["currentLevel"], "debug");
    assert_eq!(status["debugEntryCount"], 2);
    assert_eq!(status["infoEntryCount"], 1);
    assert!(status["newestDebugTimestamp"].is_string());
}

#[test]
fn diagnostics_export_reports_the_kernel_audit_that_only_core_owns() {
    let (directory, core) = core();
    core.browser_runtime
        .apply(crate::RuntimeIntent::RemoveWindow {
            operation_id: "audited-operation".to_owned(),
            window_id: "audited-window".to_owned(),
        })
        .unwrap();
    let audit = core.browser_runtime.audit().unwrap();
    let path = directory.path().join("kernel-audit.zip");

    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(core.invoke_async(command(json!({
        "type": "diagnosticsExport",
        "path": path,
        "snapshot": {
            "applicationName": "Rion Studio",
            "applicationVersion": "test",
            "packaged": false,
            "engine": "chromium",
            "engineVersion": "test",
            "shell": "electron",
            "shellVersion": "test",
            "locale": "en",
            "systemVersion": "test",
            "displays": [],
            "gpuFeatureStatusRawJson": "{}",
            "nativeRuntime": {
                "contractVersion": 23,
                "platform": "macos",
                "healthy": false,
                "snapshotComplete": true,
                "collectionErrorCodes": [],
                "nativeCreationLimit": 0,
                "recentFailures": []
            }
        }
    }))))
    .unwrap();

    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let diagnostics =
        serde_json::from_reader::<_, Value>(archive.by_name("diagnostics.json").unwrap()).unwrap();
    let native_runtime = &diagnostics["browserEngines"]["nativeRuntime"];
    assert_eq!(native_runtime["runtimeKernelRevision"], json!(audit.revision));
    assert_eq!(native_runtime["runtimeKernelPendingOperationCount"], json!(0));
    assert_eq!(native_runtime["snapshotComplete"], json!(true));
    let traced = native_runtime["recentRuntimeKernelOperations"]
        .as_array()
        .unwrap();
    assert_eq!(traced.len(), audit.trace.len());
    assert!(traced.iter().any(|entry| {
        entry["intentKind"] == "removeWindow" && entry["operationId"] == "audited-operation"
    }));
    core.shutdown();
}
