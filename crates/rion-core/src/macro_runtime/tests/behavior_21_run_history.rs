fn observed_runtime() -> (MacroRuntime, mpsc::Receiver<Vec<CoreEvent>>) {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        (
            MacroRuntime::new(Arc::new(move |batch| {
                let _ = events.send(batch);
            })),
            receiver,
        )
    }

    /// Acknowledges browser actions until the next run-finished event.
    fn next_finished_run(
        runtime: &MacroRuntime,
        receiver: &mpsc::Receiver<Vec<CoreEvent>>,
        succeed: bool,
    ) -> crate::model::MacroRunRecord {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            let Ok(batch) = receiver.recv_timeout(Duration::from_millis(5)) else {
                continue;
            };
            for event in batch {
                match event {
                    CoreEvent::BrowserActions { actions } => {
                        let mut results = success_results(actions);
                        if !succeed {
                            for result in &mut results {
                                result.ok = false;
                                result.error_code = Some("CANVAS_GONE".to_owned());
                                result.error_message = Some("canvas is gone".to_owned());
                            }
                        }
                        runtime.dispatch_results(results).unwrap();
                    }
                    CoreEvent::MacroRunFinished { run } => return run,
                    _ => {}
                }
            }
        }
        panic!("macro run did not finish");
    }

    #[test]
    fn run_history_explains_how_each_run_ended() {
        let (runtime, receiver) = observed_runtime();
        let mut limited = request(vec![scroll("on", None)]);
        limited.macros[0].repeat = MacroRepeat::Loop {
            interval_ms: 0,
            max_iterations: Some(3),
            max_duration_ms: None,
        };
        let _ = start_and_ack_focus(&runtime, &receiver, limited.clone());
        let completed = next_finished_run(&runtime, &receiver, true);
        assert_eq!(
            (completed.outcome.as_str(), completed.iterations, completed.trial),
            ("completed", 3, false)
        );
        assert_eq!(completed.macro_name, limited.macros[0].name);

        let _ = start_and_ack_focus(&runtime, &receiver, limited.clone());
        let failed = next_finished_run(&runtime, &receiver, false);
        assert_eq!(failed.outcome, "failed");
        assert_eq!(failed.failed_role_id.as_deref(), Some("r1"));
        assert!(failed.error.is_some());

        limited.macros[0].repeat = MacroRepeat::Loop {
            interval_ms: 60_000,
            max_iterations: None,
            max_duration_ms: None,
        };
        limited.macros[0].steps = vec![MacroStepDefinition::Delay {
            id: "wait".to_owned(),
            disabled: None,
            ms: 60_000,
        }];
        let _ = start_and_ack_focus(&runtime, &receiver, limited);
        runtime.stop_all_macros().unwrap();
        assert!(runtime.statuses().unwrap().is_empty());
        let stopped = next_finished_run(&runtime, &receiver, true);
        assert_eq!((stopped.outcome.as_str(), stopped.error), ("stopped", None));

        let history = runtime.run_history().unwrap();
        assert_eq!(
            history
                .iter()
                .map(|run| run.outcome.as_str())
                .collect::<Vec<_>>(),
            ["stopped", "failed", "completed"]
        );
    }

    #[test]
    fn a_trial_runs_like_a_normal_start_and_is_marked_in_the_history() {
        let (runtime, receiver) = observed_runtime();
        let trial_runtime = runtime.clone();
        let worker =
            thread::spawn(move || trial_runtime.start_trial(request(vec![scroll("on", None)])));
        let run = next_finished_run(&runtime, &receiver, true);
        assert_eq!(worker.join().unwrap().unwrap().len(), 1);
        assert_eq!(
            (run.outcome.as_str(), run.iterations, run.trial),
            ("completed", 1, true)
        );
    }

    #[test]
    fn a_run_ended_with_its_role_keeps_its_rounds_and_the_reason() {
        for crashes in [false, true] {
            let (runtime, receiver) = observed_runtime();
            let mut start = request(vec![scroll("on", None)]);
            start.macros[0].repeat = MacroRepeat::Loop {
                interval_ms: 60_000,
                max_iterations: None,
                max_duration_ms: None,
            };
            let _ = start_and_ack_focus(&runtime, &receiver, start);
            let step = next_browser_actions(&receiver);
            runtime.dispatch_results(success_results(step)).unwrap();
            let deadline = Instant::now() + Duration::from_secs(5);
            while runtime.statuses().unwrap()[0].iteration != Some(1) {
                assert!(Instant::now() < deadline, "the first round did not finish");
                thread::yield_now();
            }

            if crashes {
                runtime.terminalize_role_after_navigation_failure("r1").unwrap();
            } else {
                runtime.request_stop_role("r1").unwrap();
            }

            let run = next_finished_run(&runtime, &receiver, true);
            assert_eq!(run.iterations, 1, "crashes: {crashes}");
            let ended = (run.outcome.as_str(), run.failed_role_id.as_deref(), run.error.as_deref());
            if crashes {
                assert_eq!(ended, ("failed", Some("r1"), Some(ROLE_PAGE_STOPPED_MESSAGE)));
            } else {
                assert_eq!(ended, ("stopped", None, None));
            }
        }
    }
