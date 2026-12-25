#[test]
    fn property_generated_game_names_are_trimmed_and_bounded() {
        let mut seed = 0x5eed_u64;
        for length in 1..=160 {
            let generated = (0..length)
                .map(|_| {
                    seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
                    char::from(b'a' + ((seed >> 32) % 26) as u8)
                })
                .collect::<String>();
            let input = GameCreateInputRecord {
                name: format!("  {generated}  "),
                default_launch_url: "https://example.test/play".to_owned(),
                icon_image_data_url: None,
                cover_image_data_url: None,
            };
            let mut games = Vec::new();
            let result = create_game(&mut games, input);
            if length <= 80 {
                let game = result.unwrap();
                assert_eq!(game.name, generated);
                assert_eq!(games.len(), 1);
            } else {
                assert!(result.is_err());
                assert!(games.is_empty());
            }
        }
    }

    #[test]
    fn macro_loop_limits_tags_and_pointer_steps_are_normalized_and_bounded() {
        let create = |repeat: Value, step: Value, tags: Value| {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Pointer","roleIds":["r1"],"tags":tags,
                    "trigger":{"button":"back","ctrl":false,"alt":false,"shift":false,"meta":false},
                    "repeat":repeat,"steps":[step]
                })),
            )?;
            // The stored form must pass the same reader that loads the database.
            crate::domain::validate_collection_record(
                crate::domain::StateCollection::Macros,
                &serde_json::to_value(&created).unwrap(),
            )?;
            CoreResult::Ok(created)
        };
        let delay = json!({"type":"delay","ms":1});
        let once = json!({"type":"once"});
        let created = create(
            json!({"type":"loop","intervalMs":5,"maxIterations":3,"maxDurationMs":60_000}),
            json!({"type":"drag","xPercent":10.0,"yPercent":10.0,"toX":60.123,"toY":20.0,"durationMs":300,"disabled":true}),
            json!(["  Daily   Farm ", "daily farm", ""]),
        )
        .unwrap();
        assert_eq!(created.tags, Some(vec!["Daily Farm".to_owned()]));
        assert!(matches!(
            created.repeat,
            MacroRepeat::Loop { max_iterations: Some(3), max_duration_ms: Some(60_000), .. }
        ));
        assert!(created.steps[0].is_disabled());
        assert!(matches!(
            &created.steps[0],
            MacroStepDefinition::Drag { to_x, duration_ms: 300, .. } if *to_x == 60.12
        ));
        let plain = create(once.clone(), json!({"type":"delay","ms":1,"disabled":false}), json!([])).unwrap();
        assert_eq!(plain.tags, None);
        assert!(!serde_json::to_string(&plain).unwrap().contains("disabled"));

        for (repeat, step, tags) in [
            (json!({"type":"loop","intervalMs":0,"maxIterations":0}), delay.clone(), json!([])),
            (json!({"type":"loop","intervalMs":0,"maxDurationMs":999}), delay.clone(), json!([])),
            (once.clone(), json!({"type":"scroll","xPercent":0.0,"yPercent":0.0,"deltaX":0,"deltaY":0}), json!([])),
            (once.clone(), json!({"type":"scroll","xPercent":0.0,"yPercent":0.0,"deltaX":0,"deltaY":10_001}), json!([])),
            (once.clone(), json!({"type":"drag","xPercent":0.0,"yPercent":0.0,"toX":101.0,"toY":0.0,"durationMs":300}), json!([])),
            (once.clone(), json!({"type":"drag","xPercent":0.0,"yPercent":0.0,"toX":1.0,"toY":0.0,"durationMs":49}), json!([])),
            (once.clone(), delay.clone(), json!(["This tag is far too long to keep"])),
        ] {
            assert!(create(repeat, step, tags).is_err());
        }
    }

    #[test]
    fn macro_store_domain_contracts() {
        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Copy","roleIds":["r1"],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            let mut isolated = macros.clone();
            isolated[0].name = "Changed".to_owned();
            assert_eq!(macros[0].name, "Copy");
            assert_eq!(created.name, "Copy");
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Middle shortcut","roleIds":["r1"],
                    "trigger":{"button":"middle","ctrl":true,"alt":false,"shift":false,"meta":false},
                    "steps":[{"type":"click","button":"middle","xPercent":50,"yPercent":50}]
                })),
            )
            .unwrap();
            assert!(matches!(
                created.trigger,
                Some(MacroTrigger::MouseButton {
                    button,
                    ctrl: true,
                    alt: false,
                    shift: false,
                    meta: false,
                }) if button == "middle"
            ));
            assert!(matches!(
                &created.steps[0],
                MacroStepDefinition::Click { button: Some(button), .. } if button == "middle"
            ));
            assert!(create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Invalid mouse shortcut","roleIds":["r1"],
                    "trigger":{"button":"right","ctrl":false,"alt":false,"shift":false,"meta":false},
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .is_err());
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Reference pixels","roleIds":[],
                    "steps":[{
                        "type":"click","unit":"reference-px","anchor":"center",
                        "xReferencePx":12.4,"yReferencePx":34.6
                    }]
                })),
            )
            .unwrap();
            assert!(matches!(
                &created.steps[0],
                MacroStepDefinition::Click {
                    button: None,
                    anchor: Some(anchor),
                    position: crate::model::MacroClickDefinition::ReferencePixels {
                        x_reference_px, y_reference_px, ..
                    },
                    ..
                } if anchor == "center" && *x_reference_px == 12.0 && *y_reference_px == 35.0
            ));
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Party","roleIds":["r1","r2"],
                    "steps":[{"type":"key","code":"F1"}]
                })),
            )
            .unwrap();
            assert_eq!(created.role_ids, vec!["r1", "r2"]);
            let updated = update_macro(
                &mut macros,
                &created.id,
                macro_update(json!({"name":"Party updated"})),
            )
            .unwrap();
            assert_eq!(updated.name, "Party updated");
            delete_macro(&mut macros, &created.id).unwrap();
            assert!(macros.is_empty());
        };

        {
            let mut macros = Vec::new();
            let disabled = create_macro(
                &mut macros,
                macro_input(json!({
                    "enabled":false,"name":"Disabled","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            let enabled = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Legacy default","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(!disabled.enabled);
            assert!(enabled.enabled);
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            let parent = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":[],
                    "steps":[
                        {"type":"macro","macroId":target.id},
                        {"type":"macro","macroId":target.id,"callMode":"trigger"}
                    ]
                })),
            )
            .unwrap();
            assert!(matches!(
                &parent.steps[0],
                MacroStepDefinition::Macro { call_mode: Some(mode), .. } if mode == "wait"
            ));
            assert!(matches!(
                &parent.steps[1],
                MacroStepDefinition::Macro { call_mode: Some(mode), .. } if mode == "trigger"
            ));
        };

        {
            let mut macros = Vec::new();
            let held = create_macro(
                &mut macros,
                macro_input(json!({
                    "activationMode":"hold",
                    "name":"Held","roleIds":["r1"],
                    "trigger":{"code":"F6","ctrl":false,"alt":false,"shift":false,"meta":false},
                    "steps":[{"type":"key","code":"KeyW","action":"hold_until_stop"}]
                })),
            )
            .unwrap();
            assert_eq!(held.activation_mode, Some(MacroActivationMode::Hold));
            assert!(matches!(
                &held.steps[0],
                MacroStepDefinition::Key { action: Some(action), .. } if action == "hold_until_stop"
            ));
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "activationMode":"hold","name":"Invalid","roleIds":["r2"],
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_err()
            );
        };

        {
            let mut macros = Vec::new();
            let normalized = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Modifiers","roleIds":[],
                    "steps":[{
                        "type":"key","code":"KeyK",
                        "modifiers":["shift","primary","shift","alt"]
                    }]
                })),
            )
            .unwrap();
            assert!(matches!(
                &normalized.steps[0],
                MacroStepDefinition::Key { modifiers: Some(values), .. }
                    if values == &vec!["primary".to_owned(), "alt".to_owned(), "shift".to_owned()]
            ));
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Ambiguous","roleIds":[],
                        "steps":[{"type":"key","code":"KeyK","modifiers":["primary","ctrl"]}]
                    }))
                )
                .is_err()
            );
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Held target","roleIds":[],
                    "steps":[{"type":"key","code":"KeyW","action":"hold_until_stop"}]
                })),
            )
            .unwrap();
            let parent = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Nested","roleIds":[],
                    "steps":[{"type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            assert!(matches!(
                &target.steps[0],
                MacroStepDefinition::Key { action: Some(action), .. }
                    if action == "hold_until_stop"
            ));
            assert!(matches!(
                &parent.steps[0],
                MacroStepDefinition::Macro { macro_id, .. } if macro_id == &target.id
            ));
        };

        {
            let mut macros = Vec::new();
            for name in ["Duplicate", "Duplicate"] {
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":name,"roleIds":[],
                        "repeat":{"type":"loop","intervalMs":86_400_000_u64},
                        "steps":[{"type":"delay","ms":86_400_000_u64}]
                    })),
                )
                .unwrap();
            }
            assert_eq!(macros.len(), 2);
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Too long","roleIds":[],
                        "repeat":{"type":"loop","intervalMs":86_400_001_u64},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_err()
            );
        };

        {
            let invalid = serde_json::from_value::<MacroCreateInputRecord>(json!({
                "name":"Missing roles","steps":[{"type":"delay","ms":1}]
            }));
            assert!(invalid.is_err());
            let mut macros = Vec::new();
            let unassigned = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Unassigned","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(unassigned.role_ids.is_empty());
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Roles","roleIds":[" r1 ","r1"," r2 "],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert_eq!(created.role_ids, vec!["r1", "r2"]);
        };

        {
            let mut macros = Vec::new();
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Empty","roleIds":[],"steps":[]
                    }))
                )
                .is_err()
            );
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Click","roleIds":[],
                        "steps":[{"type":"click","xPercent":101,"yPercent":0}]
                    }))
                )
                .is_err()
            );
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Pixels","roleIds":[],
                    "steps":[{"type":"click","unit":"px","xPx":12.4,"yPx":34.6}]
                })),
            )
            .unwrap();
            assert!(matches!(
                &created.steps[0],
                MacroStepDefinition::Click {
                    button: None,
                    position: crate::model::MacroClickDefinition::Pixels {
                        x_px, y_px, ..
                    },
                    ..
                } if *x_px == 12.0 && *y_px == 35.0
            ));
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Anchored","roleIds":[],
                    "steps":[{
                        "type":"click","unit":"px","anchor":"bottom-right",
                        "xPx":-24,"yPx":-32
                    }]
                })),
            )
            .unwrap();
            assert!(matches!(
                &created.steps[0],
                MacroStepDefinition::Click {
                    button: None,
                    anchor: Some(anchor),
                    position: crate::model::MacroClickDefinition::Pixels {
                        x_px, y_px, ..
                    },
                    ..
                } if anchor == "bottom-right" && *x_px == -24.0 && *y_px == -32.0
            ));
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":["r1","r2"],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":["r1"],
                    "steps":[{"type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            clear_macro_role(&mut macros, "r1");
            assert_eq!(macros.len(), 2);
            assert_eq!(macros[0].role_ids, vec!["r2"]);
            assert!(macros[1].role_ids.is_empty());
            assert!(matches!(
                &macros[1].steps[0],
                MacroStepDefinition::Macro { macro_id, .. } if macro_id == &target.id
            ));
        };

        {
            let mut macros = Vec::new();
            create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Concurrent cleanup","roleIds":["r1","r2","r3"],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            clear_macro_role(&mut macros, "r1");
            clear_macro_role(&mut macros, "r2");
            assert_eq!(macros[0].role_ids, vec!["r3"]);
        };

        {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Zero wait","roleIds":[],
                    "repeat":{"type":"loop","intervalMs":0},
                    "steps":[{"type":"delay","ms":0}]
                })),
            )
            .unwrap();
            assert!(matches!(
                created.repeat,
                MacroRepeat::Loop { interval_ms: 0, max_iterations: None, max_duration_ms: None }
            ));
            assert!(matches!(
                created.steps[0],
                MacroStepDefinition::Delay { ms: 0, .. }
            ));
        };

        {
            let trigger = json!({"code":"F2","ctrl":false,"alt":false,"shift":false,"meta":false});
            let mut macros = Vec::new();
            let first = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"First","roleIds":["r1"],"trigger":trigger,
                    "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller-1"]},
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(matches!(
                first.shortcut_source_scope,
                MacroShortcutSourceScope::SelectedRoles { ref role_ids }
                    if role_ids == &vec!["controller-1".to_owned()]
            ));
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Overlap","roleIds":["r2"],"trigger":trigger,
                        "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller-1"]},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_err()
            );
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Separate","roleIds":["r1"],"trigger":trigger,
                        "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller-2"]},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_ok()
            );
            let middle_trigger = json!({
                "button":"middle","ctrl":true,"alt":false,"shift":false,"meta":false
            });
            create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Middle source","roleIds":["r1"],"trigger":middle_trigger,
                    "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller-3"]},
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Middle overlap","roleIds":["r2"],"trigger":middle_trigger,
                        "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller-3"]},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_err()
            );
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Middle separate","roleIds":["r2"],"trigger":middle_trigger,
                        "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller-4"]},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_ok()
            );
            assert_eq!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"No source","roleIds":["r3"],"trigger":{
                            "code":"F3","ctrl":false,"alt":false,"shift":false,"meta":false
                        },
                        "shortcutSourceScope":{"type":"selected_roles","roleIds":[]},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .unwrap_err()
                .code(),
                "MACRO_SHORTCUT_SOURCE_REQUIRED"
            );
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Reserved","roleIds":["r3"],
                        "trigger":{"code":"KeyM","ctrl":true,"alt":false,"shift":true,"meta":false},
                        "steps":[{"type":"delay","ms":1}]
                    }))
                )
                .is_err()
            );
        };

        {
            let mut macros = Vec::new();
            let default_scope = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Default scope","roleIds":["r1"],
                    "trigger":{"code":"F4","ctrl":false,"alt":false,"shift":false,"meta":false},
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(matches!(
                default_scope.shortcut_source_scope,
                MacroShortcutSourceScope::AllExecutionRoles
            ));

            let selected = create_macro(
                &mut macros,
                macro_input(json!({
                    "activationMode":"hold","name":"Delete source","roleIds":["r1"],
                    "trigger":{"code":"F5","ctrl":false,"alt":false,"shift":false,"meta":false},
                    "shortcutSourceScope":{"type":"selected_roles","roleIds":["controller"]},
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            clear_macro_role(&mut macros, "controller");
            let selected = macros.iter().find(|item| item.id == selected.id).unwrap();
            assert!(selected.trigger.is_none());
            assert_eq!(selected.activation_mode, Some(MacroActivationMode::Press));
            assert!(matches!(
                selected.shortcut_source_scope,
                MacroShortcutSourceScope::AllExecutionRoles
            ));
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"id":"target-step","type":"delay","ms":1}]
                })),
            )
            .unwrap();
            let parent = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":[],
                    "steps":[{"id":"call-step","type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            update_macro(
                &mut macros,
                &target.id,
                macro_update(json!({"name":"Renamed target"})),
            )
            .unwrap();
            assert!(matches!(
                &macros.iter().find(|item| item.id == parent.id).unwrap().steps[0],
                MacroStepDefinition::Macro { disabled: None, id, macro_id, .. }
                    if id == "call-step" && macro_id == &target.id
            ));
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Loop","roleIds":[],
                    "repeat":{"type":"loop","intervalMs":1000},
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Caller","roleIds":[],
                        "steps":[{"type":"macro","macroId":target.id}]
                    }))
                )
                .is_ok()
            );
        };

        {
            let mut macros = Vec::new();
            assert!(
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":"Missing","roleIds":[],
                        "steps":[{"type":"macro","macroId":"missing"}]
                    }))
                )
                .is_err()
            );
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            assert!(
                update_macro(
                    &mut macros,
                    &target.id,
                    macro_update(json!({
                        "steps":[{"type":"macro","macroId":target.id}]
                    }))
                )
                .is_err()
            );
            let parent = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":[],
                    "steps":[{"type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            assert!(
                update_macro(
                    &mut macros,
                    &target.id,
                    macro_update(json!({
                        "steps":[{"type":"macro","macroId":parent.id}]
                    }))
                )
                .is_err()
            );
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":[],
                    "steps":[{"type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            let updated = update_macro(
                &mut macros,
                &target.id,
                macro_update(json!({"repeat":{"type":"loop","intervalMs":500}})),
            )
            .unwrap();
            assert!(matches!(
                updated.repeat,
                MacroRepeat::Loop { interval_ms: 500 , max_iterations: None, max_duration_ms: None }
            ));
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":[],
                    "steps":[{"type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            let updated = update_macro(
                &mut macros,
                &target.id,
                macro_update(json!({
                    "steps":[{"type":"key","code":"KeyW","action":"hold_until_stop"}]
                })),
            )
            .unwrap();
            assert!(matches!(
                updated.steps[0],
                MacroStepDefinition::Key { action: Some(ref action), .. }
                    if action == "hold_until_stop"
            ));
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            for name in ["First referrer", "Second referrer"] {
                create_macro(
                    &mut macros,
                    macro_input(json!({
                        "name":name,"roleIds":[],
                        "steps":[{"type":"macro","macroId":target.id}]
                    })),
                )
                .unwrap();
            }
            let error = delete_macro(&mut macros, &target.id).unwrap_err();
            assert_eq!(error.code(), "MACRO_IN_USE");
            assert!(error.to_string().contains("First referrer"));
            assert!(error.to_string().contains("Second referrer"));
        };

        {
            let mut macros = Vec::new();
            let target = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Target","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            let parent = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Parent","roleIds":[],
                    "steps":[{"type":"macro","macroId":target.id}]
                })),
            )
            .unwrap();
            let unrelated = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Unrelated","roleIds":[],
                    "steps":[{"type":"delay","ms":1}]
                })),
            )
            .unwrap();
            let (deleted, skipped) =
                delete_macros(&mut macros, &[target.id.clone(), parent.id.clone()]);
            assert_eq!(deleted.len(), 2);
            assert!(skipped.is_empty());
            let (deleted, skipped) =
                delete_macros(&mut macros, &[unrelated.id.clone(), "missing".to_owned()]);
            assert_eq!(deleted, vec![unrelated.id]);
            assert_eq!(skipped[0].1, "not_found");
            assert!(macros.is_empty());
        };
    }

    #[test]
    fn timed_macro_key_holds_require_an_action_specific_bounded_duration() {
        for duration_ms in [20_u32, 86_400_000] {
            let mut macros = Vec::new();
            let created = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Timed hold","roleIds":["r1"],
                    "steps":[{
                        "type":"key","code":"KeyW","action":"hold_for_duration",
                        "durationMs":duration_ms
                    }]
                })),
            )
            .unwrap();
            assert!(matches!(
                &created.steps[0],
                MacroStepDefinition::Key {
                    action: Some(action),
                    duration_ms: Some(actual_duration_ms),
                    ..
                } if action == "hold_for_duration" && *actual_duration_ms == duration_ms
            ));
        }

        for (step, expected_code) in [
            (
                json!({"type":"key","code":"KeyW","action":"hold_for_duration"}),
                "MACRO_KEY_DURATION_INVALID",
            ),
            (
                json!({
                    "type":"key","code":"KeyW","action":"hold_for_duration",
                    "durationMs":19
                }),
                "MACRO_KEY_DURATION_INVALID",
            ),
            (
                json!({
                    "type":"key","code":"KeyW","action":"hold_for_duration",
                    "durationMs":86_400_001_u64
                }),
                "MACRO_KEY_DURATION_INVALID",
            ),
            (
                json!({"type":"key","code":"KeyW","action":"tap","durationMs":20}),
                "MACRO_KEY_DURATION_UNEXPECTED",
            ),
            (
                json!({
                    "type":"key","code":"KeyW","action":"hold_until_stop",
                    "durationMs":20
                }),
                "MACRO_KEY_DURATION_UNEXPECTED",
            ),
        ] {
            let mut macros = Vec::new();
            let error = create_macro(
                &mut macros,
                macro_input(json!({
                    "name":"Invalid timed hold","roleIds":["r1"],"steps":[step]
                })),
            )
            .unwrap_err();
            assert_eq!(error.code(), expected_code);
        }

        assert!(serde_json::from_value::<MacroCreateInputRecord>(json!({
            "name":"Fractional timed hold","roleIds":["r1"],
            "steps":[{
                "type":"key","code":"KeyW","action":"hold_for_duration",
                "durationMs":20.5
            }]
        }))
        .is_err());
    }

#[test]
fn source_execution_preserves_manual_scope_and_conflicts_with_all_roles() {
    let mut macros = Vec::new();
    let dynamic = create_macro(&mut macros, macro_input(json!({
        "name":"Dynamic", "executionMode":"source_role", "roleIds":["ignored"],
        "shortcutSourceScope":{"type":"selected_roles","roleIds":["r1"]},
        "steps":[{"type":"delay","ms":1}]
    }))).unwrap();
    assert!(dynamic.role_ids.is_empty());
    assert_eq!(dynamic.execution_mode, Some(crate::model::MacroExecutionMode::SourceRole));
    assert!(matches!(dynamic.shortcut_source_scope, MacroShortcutSourceScope::SelectedRoles { .. }));
    let reopened: StateMacroRecord = serde_json::from_value(serde_json::to_value(&dynamic).unwrap()).unwrap();
    assert_eq!(reopened.execution_mode, dynamic.execution_mode);
    let mut all = macro_input(json!({"name":"All", "executionMode":"source_role", "roleIds":[], "shortcutSourceScope":{"type":"all_roles"}, "trigger":{"code":"F2","ctrl":false,"alt":false,"shift":false,"meta":false}, "steps":[{"type":"delay","ms":1}]}));
    create_macro(&mut macros, all.clone()).unwrap();
    all.name = "Conflicting".into();
    all.execution_mode = None;
    all.role_ids = vec!["future".into()];
    all.shortcut_source_scope = None;
    assert_eq!(create_macro(&mut macros, all).unwrap_err().code(), "MACRO_TRIGGER_CONFLICT");
    clear_macro_role(&mut macros, "r1");
    assert!(matches!(&macros[0].shortcut_source_scope, MacroShortcutSourceScope::SelectedRoles { role_ids } if role_ids.is_empty()));
    let id = macros[0].id.clone();
    let toggled = update_macro(&mut macros, &id, MacroUpdateInputRecord {
        tags: None,
        enabled: Some(false),
        ..Default::default()
    })
    .unwrap();
    assert!(!toggled.enabled);
    assert!(matches!(&toggled.shortcut_source_scope, MacroShortcutSourceScope::SelectedRoles { role_ids } if role_ids.is_empty()));
}

    #[test]
    fn a_macro_trial_uses_unsaved_steps_for_one_round_without_changing_stored_macros() {
        let mut macros = Vec::new();
        let stored = create_macro(
            &mut macros,
            macro_input(json!({
                "name": "Buff", "enabled": false, "roleIds": ["role-1"],
                "trigger": { "code": "F6", "ctrl": false, "alt": false, "shift": false, "meta": false },
                "repeat": { "type": "loop", "intervalMs": 500 },
                "steps": [{ "type": "delay", "ms": 10 }]
            })),
        )
        .unwrap();
        let unsaved = |ms: u32| {
            macro_input(json!({
                "name": "Buff", "roleIds": ["role-1"],
                "repeat": { "type": "loop", "intervalMs": 500 },
                "steps": [{ "type": "delay", "ms": ms }]
            }))
        };
        let (records, id) =
            macro_trial_records(macros.clone(), Some(&stored.id), unsaved(25)).unwrap();
        assert_eq!(id, stored.id);
        assert_eq!(records.len(), 1);
        assert!(records[0].enabled);
        assert!(matches!(records[0].repeat, MacroRepeat::Once));
        assert!(records[0].trigger.is_none());
        assert!(matches!(records[0].steps[0], MacroStepDefinition::Delay { ms: 25, .. }));
        assert!(matches!(macros[0].steps[0], MacroStepDefinition::Delay { ms: 10, .. }));

        let (records, id) = macro_trial_records(macros.clone(), None, unsaved(30)).unwrap();
        assert_eq!(records.len(), 2);
        assert_ne!(id, stored.id);
        assert!(macro_trial_records(macros.clone(), Some("missing"), unsaved(30)).is_err());

        // The editor's hold and shortcut are not part of a trial, saved or not.
        let hold = macro_input(json!({
            "name": "Hold", "roleIds": ["role-1"], "activationMode": "hold",
            "shortcutSourceScope": { "type": "selected_roles", "roleIds": ["role-9"] },
            "trigger": { "code": "F6", "ctrl": false, "alt": false, "shift": false, "meta": false },
            "steps": [{ "type": "delay", "ms": 5 }]
        }));
        for macro_id in [None, Some(stored.id.as_str())] {
            let (records, id) =
                macro_trial_records(macros.clone(), macro_id, hold.clone()).unwrap();
            let trial = records.iter().find(|record| record.id == id).unwrap();
            assert_eq!(trial.activation_mode, Some(MacroActivationMode::Press));
            assert!(matches!(
                &trial.shortcut_source_scope,
                MacroShortcutSourceScope::SelectedRoles { role_ids } if role_ids == &["role-9"]
            ));
        }
    }
