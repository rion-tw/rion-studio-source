    #[test]
    fn a_loop_that_calls_a_failing_macro_keeps_one_status_for_it() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        let mut start = request(Vec::new());
        start.macros = vec![
            chain_definition(
                "m1",
                vec![chain_call("call", "x", "trigger")],
                MacroRepeat::Loop {
                    interval_ms: 1,
                    max_iterations: None,
                    max_duration_ms: None,
                },
            ),
            chain_definition("x", vec![key_step("tap", "KeyA", None)], MacroRepeat::Once),
        ];
        let _ = start_and_ack_focus(&runtime, &receiver, start);

        let mut failures = 0;
        while failures < 5 {
            for action in next_browser_actions(&receiver) {
                let failed = matches!(action.action, BrowserAction::Key { ref phase, .. } if phase == "hold");
                failures += usize::from(failed);
                runtime
                    .dispatch_results(vec![BrowserActionResult {
                        request_id: action.request_id,
                        ok: !failed,
                        value_json: None,
                        error_code: failed.then(|| "SYSTEM_ACTION_FAILED".to_owned()),
                        error_message: failed.then(|| "key rejected".to_owned()),
                    }])
                    .unwrap();
            }
        }

        let called = runtime
            .statuses()
            .unwrap()
            .into_iter()
            .filter(|status| status.macro_id == "x")
            .count();
        assert!(called <= 1, "{called} statuses remain for one called macro");
        // The loop may already wait for its next key. Answer it, or shutdown
        // drains only at the ten-second action deadline.
        let stopping = runtime.clone();
        let shutdown = thread::spawn(move || stopping.shutdown());
        acknowledge_until(&runtime, &receiver, |_| shutdown.is_finished());
        shutdown.join().unwrap();
    }

    #[test]
    fn a_stale_status_list_is_never_published_after_a_newer_one() {
        let published = Arc::new(Mutex::new(Vec::<usize>::new()));
        let (entered, first_publication) = mpsc::channel();
        let (resume, resumed) = mpsc::channel::<()>();
        let resumed = Mutex::new(Some(resumed));
        let log = Arc::clone(&published);
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let [CoreEvent::MacroStatuses { statuses, .. }] = batch.as_slice() else {
                return;
            };
            let first = resumed.lock().unwrap().take();
            if let Some(resumed) = first {
                entered.send(()).unwrap();
                let _ = resumed.recv_timeout(Duration::from_secs(2));
            }
            log.lock().unwrap().push(statuses.len());
        }));
        runtime.seed_running_status("m1", "r1").unwrap();
        let older_runtime = runtime.clone();
        let older = thread::spawn(move || older_runtime.emit_statuses());
        first_publication.recv_timeout(Duration::from_secs(2)).unwrap();
        let newer_runtime = runtime.clone();
        let newer = thread::spawn(move || {
            newer_runtime.remove_statuses(|status| status.macro_id == "m1").unwrap();
        });
        let deadline = Instant::now() + Duration::from_secs(2);
        while !runtime.statuses().unwrap().is_empty() {
            assert!(Instant::now() < deadline);
            thread::yield_now();
        }
        thread::sleep(Duration::from_millis(50));
        resume.send(()).unwrap();
        older.join().unwrap();
        newer.join().unwrap();

        assert_eq!(*published.lock().unwrap(), [1, 0]);
    }

    /// Registers a root that runs on both Roles and puts both into recovery,
    /// with `r1` already resumed and waiting only for `r2`.
    fn recovering_pair(runtime: &MacroRuntime, source_role_id: Option<&str>) {
        let control = new_invocation_control(
            "macro-invocation-pair".to_owned(),
            "m1".to_owned(),
            HashSet::from(["r1".to_owned(), "r2".to_owned()]),
        );
        *control.restart_intent.lock().unwrap() = Some(MacroRestartIntent {
            macro_id: "m1".to_owned(),
            sequence: 12,
            source_role_id: source_role_id.map(str::to_owned),
        });
        *control.finished.0.lock().unwrap() = true;
        runtime
            .shared
            .inner
            .lock()
            .unwrap()
            .invocations
            .insert(control.id.clone(), Arc::clone(&control));
        let first = runtime.ensure_input_recovery("rec-a", "r1").unwrap();
        runtime.ensure_input_recovery("rec-b", "r2").unwrap();
        runtime.shared.inner.lock().unwrap().invocations.clear();
        assert!(runtime.resume_role_input("r1", first.input_epoch).unwrap());
        assert!(!runtime.statuses().unwrap().is_empty());
    }

    #[test]
    fn stopping_a_macro_during_group_recovery_releases_the_role_that_already_resumed() {
        for (source_role_id, stops_all) in [(None, false), (Some("r1"), false), (None, true)] {
            let runtime = MacroRuntime::new(Arc::new(|_| {}));
            recovering_pair(&runtime, source_role_id);

            match source_role_id {
                Some(source) => runtime.stop_source_macro_from_role("m1", source).unwrap(),
                None if stops_all => runtime.stop_all_macros().unwrap(),
                None => runtime.stop_macro("m1").unwrap(),
            }

            let inner = runtime.shared.inner.lock().unwrap();
            assert!(!inner.recovering_role_ids.contains("r1"), "{source_role_id:?}");
            assert!(!inner.input_recovery_by_role.contains_key("r1"), "{source_role_id:?}");
            // r2 still finishes its own surface recovery.
            assert!(inner.recovering_role_ids.contains("r2"), "{source_role_id:?}");
            assert!(inner.statuses.is_empty(), "{source_role_id:?}: {:?}", inner.statuses);
        }
    }

    #[test]
    fn application_suspend_ends_recovering_statuses_with_their_recovery() {
        let runtime = MacroRuntime::new(Arc::new(|_| {}));
        recovering_pair(&runtime, None);

        runtime.suspend_for_application_lifecycle().unwrap();

        assert!(runtime.statuses().unwrap().is_empty());
        // Import refuses only Macros that are still active.
        let lease = runtime.acquire_mutation(vec!["m1".to_owned()], false).unwrap();
        runtime.release_mutation(&lease).unwrap();
    }

    #[test]
    fn an_import_lease_is_refused_while_the_macro_is_still_focusing_its_roles() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        let starting_runtime = runtime.clone();
        let starting = thread::spawn(move || {
            starting_runtime.start(request(vec![MacroStepDefinition::Delay {
                id: "wait".to_owned(),
                disabled: None,
                ms: 60_000,
            }]))
        });
        let focus = next_browser_actions(&receiver);

        let refused = runtime.acquire_mutation(vec!["m1".to_owned()], false).unwrap_err();
        assert_eq!(refused.code(), "MACRO_MUTATION_BUSY");

        runtime.dispatch_results(success_results(focus)).unwrap();
        starting.join().unwrap().unwrap();
        runtime.stop_macro("m1").unwrap();
    }
