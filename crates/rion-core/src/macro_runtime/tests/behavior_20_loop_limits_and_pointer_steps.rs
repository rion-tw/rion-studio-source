/// Runs a Macro to its own end while acknowledging every browser action.
    fn run_to_completion(start: MacroStartRequest) -> Vec<(String, BrowserAction)> {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        let _ = start_and_ack_focus(&runtime, &receiver, start);
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut performed = Vec::new();
        while !runtime.statuses().unwrap().is_empty() {
            assert!(Instant::now() < deadline, "macro did not finish by itself");
            let Ok(batch) = receiver.recv_timeout(Duration::from_millis(5)) else {
                continue;
            };
            for event in batch {
                if let CoreEvent::BrowserActions { actions } = event {
                    performed.extend(
                        actions
                            .iter()
                            .map(|request| (request.role_id.clone(), request.action.clone())),
                    );
                    runtime.dispatch_results(success_results(actions)).unwrap();
                }
            }
        }
        performed
    }

    fn percent(x_percent: f64, y_percent: f64) -> crate::model::MacroClickDefinition {
        crate::model::MacroClickDefinition::Percent {
            unit: None,
            x_percent,
            y_percent,
        }
    }

    fn scroll(id: &str, disabled: Option<bool>) -> MacroStepDefinition {
        MacroStepDefinition::Scroll {
            id: id.to_owned(),
            disabled,
            anchor: None,
            position: percent(50.0, 50.0),
            delta_x: 0,
            delta_y: 120,
        }
    }

    #[test]
    fn a_round_limit_ends_the_loop_and_disabled_steps_never_run() {
        let mut start = request(vec![
            scroll("on", None),
            scroll("off", Some(true)),
        ]);
        start.macros[0].repeat = MacroRepeat::Loop {
            interval_ms: 0,
            max_iterations: Some(3),
            max_duration_ms: None,
        };
        let performed = run_to_completion(start);
        assert_eq!(performed.len(), 3);
        assert!(performed.iter().all(|(_, action)| matches!(
            action,
            BrowserAction::Wheel { delta_x: 0, delta_y: 120, x, y, .. } if *x == 50.0 && *y == 50.0
        )));
    }

    #[test]
    fn a_time_limit_ends_every_role_after_the_same_round() {
        let mut start = request(vec![scroll("on", None)]);
        start.macros[0].role_ids = vec!["r1".to_owned(), "r2".to_owned()];
        start.active_role_ids = vec!["r1".to_owned(), "r2".to_owned()];
        start.macros[0].repeat = MacroRepeat::Loop {
            interval_ms: 5,
            max_iterations: None,
            max_duration_ms: Some(80),
        };
        let performed = run_to_completion(start);
        let rounds = |role: &str| performed.iter().filter(|(id, _)| id == role).count();
        assert!(rounds("r1") >= 1);
        assert_eq!(rounds("r1"), rounds("r2"));
    }

    #[test]
    fn a_drag_presses_moves_in_order_and_releases_at_the_end_point() {
        let performed = run_to_completion(request(vec![MacroStepDefinition::Drag {
            id: "drag".to_owned(),
            disabled: None,
            button: None,
            anchor: None,
            position: percent(10.0, 20.0),
            to_x: 60.0,
            to_y: 20.0,
            duration_ms: 100,
        }]));
        let edges = performed
            .iter()
            .map(|(_, action)| match action {
                BrowserAction::Pointer { phase, x, y, button, .. } => {
                    assert_eq!(button, "left");
                    assert_eq!(*y, 20.0);
                    (phase.as_str(), *x)
                }
                other => panic!("unexpected drag action: {other:?}"),
            })
            .collect::<Vec<_>>();
        assert_eq!(
            edges,
            [
                ("down", 10.0),
                ("move", 22.5),
                ("move", 35.0),
                ("move", 47.5),
                ("move", 60.0),
                ("up", 60.0),
            ]
        );
    }

    #[test]
    fn stopping_a_drag_still_releases_the_pressed_button() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let (runtime, waits) = runtime_with_manual_wait(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        let _ = start_and_ack_focus(
            &runtime,
            &receiver,
            request(vec![MacroStepDefinition::Drag {
                id: "drag".to_owned(),
                disabled: None,
                button: Some("right".to_owned()),
                anchor: None,
                position: percent(10.0, 20.0),
                to_x: 60.0,
                to_y: 20.0,
                duration_ms: 100,
            }]),
        );
        next_wait(&waits).release.send(()).unwrap();
        let down = next_browser_actions(&receiver);
        assert!(matches!(&down[0].action, BrowserAction::Pointer { phase, .. } if phase == "down"));
        runtime.dispatch_results(success_results(down)).unwrap();
        let _held = next_wait(&waits);
        let stopping_runtime = runtime.clone();
        let stopping = thread::spawn(move || stopping_runtime.stop_macro("m1"));
        let up = next_browser_actions(&receiver);
        assert_eq!(up[0].intent, "cleanup");
        assert!(matches!(
            &up[0].action,
            BrowserAction::Pointer { phase, x, button, .. }
                if phase == "up" && *x == 10.0 && button == "right"
        ));
        runtime.dispatch_results(success_results(up)).unwrap();
        stopping.join().unwrap().unwrap();
    }

    #[test]
    fn a_time_limit_shorter_than_the_interval_ends_after_the_first_round() {
        let mut start = request(vec![scroll("on", None)]);
        start.macros[0].repeat = MacroRepeat::Loop {
            interval_ms: 60_000,
            max_iterations: None,
            max_duration_ms: Some(30_000),
        };
        assert_eq!(run_to_completion(start).len(), 1);
    }

    #[test]
    fn a_disabled_call_neither_needs_its_macro_nor_ties_the_caller_to_it() {
        let mut start = request(Vec::new());
        let mut call = chain_call("call", "unassigned", "wait");
        let mut unassigned = chain_definition(
            "unassigned",
            vec![scroll("never", None)],
            MacroRepeat::Once,
        );
        unassigned.role_ids.clear();
        start.macros = vec![
            chain_definition("m1", vec![call.clone(), scroll("on", None)], MacroRepeat::Once),
            unassigned,
        ];
        let refused = MacroRuntime::new(Arc::new(|_| {})).start(start.clone()).unwrap_err();
        assert_eq!(refused.to_string(), UNASSIGNED_WORKFLOW_MESSAGE);
        let available = |start: &MacroStartRequest| {
            crate::overlay::ensure_macro_available(&start.macros, "r1", "m1").is_ok()
        };
        assert!(!available(&start));

        if let MacroStepDefinition::Macro { disabled, .. } = &mut call {
            *disabled = Some(true);
        }
        start.macros[0].steps[0] = call;
        assert!(available(&start));
        assert_eq!(run_to_completion(start).len(), 1);
    }

    #[test]
    fn a_running_drag_does_not_delay_the_release_of_another_held_key() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        let mut hold = key_step("hold", "KeyW", None);
        if let MacroStepDefinition::Key { action, .. } = &mut hold {
            *action = Some("hold_until_stop".to_owned());
        }
        let _ = start_and_ack_focus(&runtime, &receiver, request(vec![hold]));
        let pressed = next_browser_actions(&receiver);
        assert_key_actions_for_roles(&pressed, "KeyW", "hold", &["r1"]);
        runtime.dispatch_results(success_results(pressed)).unwrap();

        let mut drag = request(vec![MacroStepDefinition::Drag {
            id: "drag".to_owned(),
            disabled: None,
            button: None,
            anchor: None,
            position: percent(10.0, 20.0),
            to_x: 60.0,
            to_y: 20.0,
            duration_ms: 10_000,
        }]);
        drag.macro_id = "m2".to_owned();
        drag.macros[0].id = "m2".to_owned();
        let _ = start_and_ack_focus(&runtime, &receiver, drag);
        let down = next_browser_actions(&receiver);
        assert!(matches!(&down[0].action, BrowserAction::Pointer { phase, .. } if phase == "down"));
        runtime.dispatch_results(success_results(down)).unwrap();

        let stopping_runtime = runtime.clone();
        let stopping = thread::spawn(move || stopping_runtime.stop_macro("m1"));
        loop {
            let actions = next_browser_actions(&receiver);
            let released = matches!(&actions[0].action, BrowserAction::Key { phase, .. } if phase == "release");
            assert!(
                !matches!(&actions[0].action, BrowserAction::Pointer { phase, .. } if phase == "up"),
                "the release waited for the drag to end"
            );
            runtime.dispatch_results(success_results(actions)).unwrap();
            if released {
                break;
            }
        }
        stopping.join().unwrap().unwrap();
        assert!(runtime.statuses().unwrap().iter().any(|status| status.macro_id == "m2"));
        let stopping_runtime = runtime.clone();
        let stopping = thread::spawn(move || stopping_runtime.stop_macro("m2"));
        assert!(acknowledge_until(&runtime, &receiver, |runtime| {
            runtime.statuses().unwrap().is_empty()
        }));
        stopping.join().unwrap().unwrap();
    }

    #[test]
    fn a_drag_whose_page_was_replaced_fails_alone_and_leaves_the_role_usable() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        let drag = request(vec![MacroStepDefinition::Drag {
            id: "drag".to_owned(),
            disabled: None,
            button: None,
            anchor: None,
            position: percent(10.0, 20.0),
            to_x: 60.0,
            to_y: 20.0,
            duration_ms: 100,
        }]);
        let _ = start_and_ack_focus(&runtime, &receiver, drag);
        for (phase, ok) in [("down", true), ("move", false), ("up", true)] {
            let actions = next_browser_actions(&receiver);
            assert!(matches!(
                &actions[0].action,
                BrowserAction::Pointer { phase: actual, .. } if actual == phase
            ));
            let mut results = success_results(actions);
            if !ok {
                results[0].ok = false;
                results[0].error_code = Some("BROWSER_ACTION_STALE".to_owned());
                results[0].error_message = Some("the document was replaced".to_owned());
            }
            runtime.dispatch_results(results).unwrap();
        }
        assert!(acknowledge_until(&runtime, &receiver, |runtime| {
            runtime.statuses().unwrap().iter().any(|status| status.state == "failed")
        }));

        let _ = start_and_ack_focus(&runtime, &receiver, request(vec![scroll("on", None)]));
        let next = next_browser_actions(&receiver);
        assert!(matches!(&next[0].action, BrowserAction::Wheel { .. }));
        runtime.dispatch_results(success_results(next)).unwrap();
        runtime.shutdown();
    }
