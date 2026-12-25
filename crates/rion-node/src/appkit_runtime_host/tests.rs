use super::native_callback_json::valid_placement_diagnostics;
use super::tab_metadata::AppKitRuntimeTabAudio;
use super::*;

#[test]
fn native_handle_requires_exact_pointer_width_native_endian_bytes() {
    let address = 0x1000usize;
    let decoded = decode_native_view_handle(&address.to_ne_bytes()).unwrap();
    assert_eq!(decoded.as_ptr() as usize, address);
    assert!(decode_native_view_handle(&[0; 4]).is_err());
    assert!(decode_native_view_handle(&0usize.to_ne_bytes()).is_err());
    assert!(decode_native_view_handle(&1usize.to_ne_bytes()).is_err());
}

#[test]
fn host_identity_rejects_ambiguous_or_zero_generation_values() {
    assert!(
        ValidatedHostIdentity::validate(AppKitRuntimeHostIdentity {
            logical_window_id: "window-1".to_owned(),
            launch_generation: "launch-1".to_owned(),
            native_generation: 1,
        })
        .is_ok()
    );
    for logical_window_id in ["", " window", "window/1", "window\\1"] {
        assert!(
            ValidatedHostIdentity::validate(AppKitRuntimeHostIdentity {
                logical_window_id: logical_window_id.to_owned(),
                launch_generation: "launch-1".to_owned(),
                native_generation: 1,
            })
            .is_err()
        );
    }
    assert!(
        ValidatedHostIdentity::validate(AppKitRuntimeHostIdentity {
            logical_window_id: "window-1".to_owned(),
            launch_generation: "launch-1".to_owned(),
            native_generation: 0,
        })
        .is_err()
    );
}

#[test]
fn expected_identity_fences_all_three_native_ownership_dimensions() {
    let identity = ValidatedHostIdentity {
        logical_window_id: "window-1".to_owned(),
        launch_generation: "launch-1".to_owned(),
        native_generation: 3,
    };
    assert!(identity.matches(&AppKitRuntimeHostIdentity {
        logical_window_id: "window-1".to_owned(),
        launch_generation: "launch-1".to_owned(),
        native_generation: 3,
    }));
    assert!(!identity.matches(&AppKitRuntimeHostIdentity {
        logical_window_id: "window-1".to_owned(),
        launch_generation: "launch-1".to_owned(),
        native_generation: 2,
    }));
}

#[test]
fn projection_revision_requires_canonical_positive_u64_text() {
    assert_eq!(validate_projection_revision("1").unwrap(), 1);
    assert_eq!(
        validate_projection_revision("18446744073709551615").unwrap(),
        u64::MAX
    );
    for revision in [
        "",
        "0",
        "01",
        "+1",
        " 1",
        "1 ",
        "-1",
        "18446744073709551616",
    ] {
        assert!(
            validate_projection_revision(revision).is_err(),
            "{revision:?}"
        );
    }
}

#[test]
fn tab_projection_requires_bounded_unique_metadata_and_exact_active_identity() {
    let tab = || AppKitRuntimeTabProjection {
        tab_id: "tab-1".to_owned(),
        name: "Primary".to_owned(),
        phase: "ready".to_owned(),
        tab_type: "role".to_owned(),
        workspace_template: None,
        audible: false,
        audio_muted: false,
    };
    let validated = validate_tab_projection(vec![tab()], Some("tab-1")).unwrap();
    assert_eq!(validated.len(), 1);
    assert_eq!(validated[0].tab_id, "tab-1");
    assert!(
        validate_tab_projection(
            vec![AppKitRuntimeTabProjection {
                tab_id: "popup-1".to_owned(),
                name: "Controlled Popup".to_owned(),
                tab_type: "popup".to_owned(),
                ..tab()
            }],
            Some("popup-1")
        )
        .is_ok()
    );

    assert!(validate_tab_projection(vec![tab()], None).is_err());
    assert!(validate_tab_projection(vec![tab()], Some("tab-2")).is_err());
    assert!(validate_tab_projection(vec![tab(), tab()], Some("tab-1")).is_err());
    assert!(
        validate_tab_projection(
            vec![AppKitRuntimeTabProjection {
                tab_type: "html".to_owned(),
                ..tab()
            }],
            Some("tab-1")
        )
        .is_err()
    );
    assert!(validate_tab_projection(Vec::new(), None).is_ok());
}

fn tab_strip_labels() -> AppKitRuntimeTabStripLabels {
    AppKitRuntimeTabStripLabels {
        close_tab: "停止並關閉分頁".to_owned(),
        open_launcher: "開啟角色或工作區".to_owned(),
        playing_audio: "正在播放聲音".to_owned(),
        scroll_left: "向左捲動分頁".to_owned(),
        scroll_right: "向右捲動分頁".to_owned(),
        status_activating: "正在啟動分頁…".to_owned(),
        status_degraded: "部分功能目前無法使用。".to_owned(),
        status_failed: "無法啟動分頁。選取以重試。".to_owned(),
        tab_muted: "分頁已靜音".to_owned(),
    }
}

fn projected_role(audible: bool, audio_muted: bool) -> Vec<TabProjectionFingerprint> {
    vec![TabProjectionFingerprint {
        tab_id: "tab-1".to_owned(),
        name: "Primary".to_owned(),
        phase: "ready".to_owned(),
        tab_type: "role".to_owned(),
        workspace_template: None,
        audible,
        audio_muted,
    }]
}

fn projected_state() -> NativeHostState {
    NativeHostState {
        projection_revision: 4,
        projected_tab_ids: vec!["tab-1".to_owned()],
        projected_tab_fingerprints: projected_role(false, false),
        projected_tab_labels: Some(tab_strip_labels()),
        projected_active_tab_id: Some("tab-1".to_owned()),
        ..NativeHostState::new()
    }
}

#[test]
fn a_replayed_revision_conflicts_when_only_audio_or_a_label_changed() {
    let labels = tab_strip_labels();
    assert!(!NativeHostState::new().projects(&[], &labels, None));
    let state = projected_state();
    assert!(state.projects(&projected_role(false, false), &labels, Some("tab-1")));
    assert!(!state.projects(&projected_role(false, true), &labels, Some("tab-1")));
    assert!(!state.projects(&projected_role(true, false), &labels, Some("tab-1")));
    assert!(!state.projects(&projected_role(false, false), &labels, None));
    let relabeled = AppKitRuntimeTabStripLabels {
        scroll_left: "Scroll tabs left".to_owned(),
        ..tab_strip_labels()
    };
    assert!(!state.projects(&projected_role(false, false), &relabeled, Some("tab-1")));
}

#[test]
fn tab_metadata_follows_only_the_verified_tabs_and_revision() {
    let audio = |tab_id: &str| AppKitRuntimeTabAudio {
        tab_id: tab_id.to_owned(),
        audible: true,
        audio_muted: true,
    };
    let mut state = projected_state();
    assert_eq!(
        state.with_tab_audio(5, &[audio("tab-1")]).unwrap(),
        projected_role(true, true)
    );
    assert!(state.with_tab_audio(4, &[audio("tab-1")]).is_err());
    assert!(state.with_tab_audio(5, &[]).is_err());
    assert!(state.with_tab_audio(5, &[audio("tab-2")]).is_err());
    assert!(
        state
            .with_tab_audio(5, &[audio("tab-1"), audio("tab-2")])
            .is_err()
    );
    state.projection_poisoned = true;
    assert!(state.with_tab_audio(5, &[audio("tab-1")]).is_err());
}

#[test]
fn tab_metadata_carries_audio_and_requires_every_bounded_label() {
    let json = tab_metadata_json(&projected_role(true, false), &tab_strip_labels()).unwrap();
    let metadata: serde_json::Value = serde_json::from_slice(json.to_bytes()).unwrap();
    assert_eq!(
        metadata["tabs"],
        serde_json::json!({ "tab-1": { "audible": true, "audioMuted": false } })
    );
    assert_eq!(metadata["labels"]["openLauncher"], "開啟角色或工作區");
    assert_eq!(metadata["labels"].as_object().unwrap().len(), 9);

    for tab_muted in [String::new(), "muted\0".to_owned(), "x".repeat(513)] {
        let labels = AppKitRuntimeTabStripLabels {
            tab_muted,
            ..tab_strip_labels()
        };
        assert!(tab_metadata_json(&projected_role(false, false), &labels).is_err());
    }
}

#[test]
fn workspace_divider_projection_requires_exact_contained_unique_geometry() {
    let bounds = AppKitWorkspaceDividerBounds {
        x: 0,
        y: 40,
        width: 960,
        height: 640,
    };
    let divider = || AppKitRuntimeWorkspaceDividerProjection {
        resize_indicators: None,
        tab_id: "tab-1".to_owned(),
        attempt_generation: "attempt-1".to_owned(),
        divider_index: 0,
        axis: "vertical".to_owned(),
        bounds: AppKitWorkspaceDividerBounds {
            x: 478,
            y: 40,
            width: 4,
            height: 640,
        },
        visible: true,
    };
    let validated = validate_workspace_divider_projection(bounds.clone(), vec![divider()]).unwrap();
    assert_eq!(validated.dividers.len(), 1);
    assert_eq!(validated.dividers[0].axis, "vertical");

    assert!(
        validate_workspace_divider_projection(bounds.clone(), vec![divider(), divider()]).is_err()
    );
    assert!(
        validate_workspace_divider_projection(
            bounds,
            vec![AppKitRuntimeWorkspaceDividerProjection {
                bounds: AppKitWorkspaceDividerBounds {
                    x: 958,
                    y: 40,
                    width: 4,
                    height: 640,
                },
                ..divider()
            }]
        )
        .is_err()
    );
}

#[test]
fn native_exports_retain_the_bounded_callback_boundary_in_test_builds() {
    assert_eq!(APPKIT_EVENT_QUEUE_CAPACITY, 64);
    std::hint::black_box((
        MAX_NATIVE_FIELD_BYTES,
        MAX_NATIVE_JSON_BYTES,
        MAX_SERIALIZED_EVENT_BYTES,
    ));
    let _ = attach_appkit_runtime_host;
    let _ = appkit_layout_callback;
    let _ = appkit_action_callback;
    let _ = AppKitCallbackContext::emit;
    let _ = CallbackFailure::InvalidNativeEvent as u8;
    let identity = ValidatedHostIdentity {
        logical_window_id: "window-1".to_owned(),
        launch_generation: "launch-1".to_owned(),
        native_generation: 1,
    };
    assert_eq!(identity.json()["nativeGeneration"], 1);
}

#[test]
fn native_action_serialization_retains_only_fields_owned_by_the_action_type() {
    let dense = || {
        serde_json::json!({
            "type": "modifierFocusNeutralized",
            "sessionId": null,
            "tabId": "tab-1",
            "sourceWindowId": "window-1",
            "targetWindowId": null,
            "beforeTabId": null,
            "orderedTabIds": null,
            "statusIdentity": null,
            "screenX": null,
            "screenY": null,
            "grabRatioX": null,
            "grabRatioY": null,
            "tabWidth": null,
            "tabHeight": null,
            "modifierCount": 2,
            "cancelled": false,
            "focused": false,
            "minimized": false,
            "visible": false
        })
        .as_object()
        .cloned()
        .unwrap()
    };

    let mut modifier = dense();
    retain_native_action_fields("modifierFocusNeutralized", &mut modifier);
    assert_eq!(
        serde_json::Value::Object(modifier),
        serde_json::json!({
            "type": "modifierFocusNeutralized",
            "tabId": "tab-1",
            "sourceWindowId": "window-1",
            "modifierCount": 2
        })
    );

    let mut launcher = dense();
    let mut retry = dense();
    retry.insert("type".to_owned(), serde_json::json!("retryWorkspaceSlot"));
    let receipt = serde_json::json!({"slotId": "slot-1", "loadId": "load-2", "revision": 3});
    retry.insert("statusIdentity".to_owned(), receipt.clone());
    retain_native_action_fields("retryWorkspaceSlot", &mut retry);
    assert_eq!(
        serde_json::Value::Object(retry),
        serde_json::json!({
            "type": "retryWorkspaceSlot", "sourceWindowId": "window-1", "record": receipt
        })
    );

    launcher.insert(
        "type".to_owned(),
        serde_json::Value::String("openLauncher".to_owned()),
    );
    retain_native_action_fields("openLauncher", &mut launcher);
    assert_eq!(
        serde_json::Value::Object(launcher),
        serde_json::json!({
            "type": "openLauncher",
            "sourceWindowId": "window-1"
        })
    );

    let mut handoff = dense();
    handoff.insert(
        "type".to_owned(),
        serde_json::Value::String("modifierHandoffStarted".to_owned()),
    );
    retain_native_action_fields("modifierHandoffStarted", &mut handoff);
    assert_eq!(
        serde_json::Value::Object(handoff),
        serde_json::json!({
            "type": "modifierHandoffStarted",
            "tabId": "tab-1",
            "sourceWindowId": "window-1"
        })
    );

    let diagnostics = serde_json::json!({
        "zoomed": false,
        "fullScreen": false,
        "minimized": false,
        "frameX": 10.0,
        "frameY": 20.0,
        "frameWidth": 1280.0,
        "frameHeight": 720.0,
        "triggerEventType": 10,
        "triggerKeyCode": 16,
        "triggerModifierFlags": 0,
        "firstResponderCategory": "roleSurface",
        "physicalInputSequence": "4"
    });
    assert!(valid_placement_diagnostics(&diagnostics));
    let mut malformed = diagnostics.clone();
    malformed
        .as_object_mut()
        .unwrap()
        .insert("physicalInputSequence".to_owned(), serde_json::json!(4));
    assert!(!valid_placement_diagnostics(&malformed));

    let mut placement = dense();
    placement.insert(
        "type".to_owned(),
        serde_json::Value::String("windowPlacementChanged".to_owned()),
    );
    placement.insert("placementDiagnostics".to_owned(), diagnostics.clone());
    retain_native_action_fields("windowPlacementChanged", &mut placement);
    assert_eq!(
        serde_json::Value::Object(placement),
        serde_json::json!({
            "type": "windowPlacementChanged",
            "sourceWindowId": "window-1",
            "placementDiagnostics": diagnostics
        })
    );

    let mut refused_entry = dense();
    refused_entry.insert(
        "type".to_owned(),
        serde_json::Value::String("windowFullscreenEntryFailed".to_owned()),
    );
    retain_native_action_fields("windowFullscreenEntryFailed", &mut refused_entry);
    assert_eq!(
        serde_json::Value::Object(refused_entry),
        serde_json::json!({
            "type": "windowFullscreenEntryFailed",
            "sourceWindowId": "window-1"
        })
    );
}

#[cfg(feature = "desktop-e2e")]
#[test]
fn desktop_e2e_show_menu_export_is_identity_and_tab_fenced() {
    let operation: fn(NonNull<c_void>, &CStr) -> Result<bool> = desktop_e2e_accessibility_show_menu;
    std::hint::black_box(operation);

    const SOURCE: &str = include_str!("../appkit_runtime_host.rs");
    let export = SOURCE
        .split("#[napi(js_name = \"desktopE2eAccessibilityShowMenu\")]")
        .nth(1)
        .and_then(|source| source.split("#[napi(js_name =").next())
        .expect("missing desktop-E2E accessibility show-menu export");
    assert!(export.contains("validate_identifier(&tab_id, \"tab\")"));
    assert!(export.contains("self.with_live_controller(&expected"));
    assert!(export.contains("desktop_e2e_accessibility_show_menu(controller, &tab_id)"));
}
