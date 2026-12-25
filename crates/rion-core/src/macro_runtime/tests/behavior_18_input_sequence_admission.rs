    fn occupy_input_sequence(runtime: &MacroRuntime, role_id: &str) -> RoleInputSequenceGuard {
        let control = new_invocation_control(
            format!("occupies-{role_id}"),
            "occupant".to_owned(),
            HashSet::from([role_id.to_owned()]),
        );
        acquire_input_sequence(
            &runtime.shared,
            role_id,
            &control,
            RoleInputSequenceAccess::Step,
        )
        .unwrap()
    }

    fn wait_for_sequence_waiters(runtime: &MacroRuntime, role_id: &str, count: usize) {
        let sequence = keyed_lock(&runtime.shared.input_sequence_role_locks, role_id).unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while sequence.state.lock().unwrap().waiters.len() != count {
            assert!(Instant::now() < deadline, "expected {count} sequence waiters");
            thread::yield_now();
        }
    }

    fn key_step(id: &str, code: &str, duration_ms: Option<u32>) -> MacroStepDefinition {
        let action = if duration_ms.is_some() { "hold_for_duration" } else { "tap" };
        MacroStepDefinition::Key {
            id: id.to_owned(),
            disabled: None,
            code: code.to_owned(),
            modifiers: None,
            action: Some(action.to_owned()),
            label: None,
            duration_ms,
        }
    }

    /// Runs `m1` until it holds KeyW for `duration_ms` on `r1`.
    fn start_timed_hold(
        runtime: &MacroRuntime,
        receiver: &mpsc::Receiver<Vec<CoreEvent>>,
        duration_ms: u32,
    ) {
        let hold = request(vec![key_step("timed", "KeyW", Some(duration_ms))]);
        let _ = start_and_ack_focus(runtime, receiver, hold);
        let pressed = next_browser_actions(receiver);
        assert_key_actions_for_roles(&pressed, "KeyW", "hold", &["r1"]);
        runtime.dispatch_results(success_results(pressed)).unwrap();
        let sequence = keyed_lock(&runtime.shared.input_sequence_role_locks, "r1").unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while sequence.state.lock().unwrap().timed_hold.is_none() {
            assert!(Instant::now() < deadline);
            thread::yield_now();
        }
    }

    #[test]
    fn stopping_a_macro_that_waits_behind_a_timed_hold_does_not_wait_for_that_hold() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        start_timed_hold(&runtime, &receiver, 60_000);
        let mut second = request(vec![key_step("tap", "KeyA", None)]);
        second.macro_id = "m2".to_owned();
        second.macros[0].id = "m2".to_owned();
        let _ = start_and_ack_focus(&runtime, &receiver, second);
        wait_for_sequence_waiters(&runtime, "r1", 1);

        let stopping_runtime = runtime.clone();
        let (stopped, stop_result) = mpsc::channel();
        thread::spawn(move || stopped.send(stopping_runtime.stop_macro("m2")));
        stop_result
            .recv_timeout(Duration::from_secs(2))
            .expect("the stop waited for another Macro's timed hold")
            .unwrap();

        assert_eq!(
            runtime
                .statuses()
                .unwrap()
                .iter()
                .map(|status| status.macro_id.as_str())
                .collect::<Vec<_>>(),
            ["m1"]
        );
        assert_no_browser_actions(&receiver, Duration::from_millis(25));
        let stopping_runtime = runtime.clone();
        let stopping = thread::spawn(move || stopping_runtime.stop_macro("m1"));
        let released = next_browser_actions(&receiver);
        assert_key_actions_for_roles(&released, "KeyW", "release", &["r1"]);
        runtime.dispatch_results(success_results(released)).unwrap();
        stopping.join().unwrap().unwrap();
    }

    #[test]
    fn input_sequences_are_granted_in_arrival_order_and_skip_cancelled_waiters() {
        let runtime = MacroRuntime::new(Arc::new(|_| {}));
        let first = occupy_input_sequence(&runtime, "r1");
        let (granted, order) = mpsc::channel();
        let mut controls = Vec::new();
        let mut waiting = Vec::new();
        for index in 0..3 {
            let control = new_invocation_control(
                format!("waiter-{index}"),
                "waiter".to_owned(),
                HashSet::from(["r1".to_owned()]),
            );
            controls.push(Arc::clone(&control));
            let runtime = runtime.clone();
            let granted = granted.clone();
            waiting.push(thread::spawn({
                let runtime = runtime.clone();
                move || {
                    let access = acquire_input_sequence(
                        &runtime.shared,
                        "r1",
                        &control,
                        RoleInputSequenceAccess::Step,
                    );
                    granted.send((index, access.is_ok())).unwrap();
                }
            }));
            wait_for_sequence_waiters(&runtime, "r1", index + 1);
        }

        cancel_control(&controls[0]);
        assert_eq!(order.recv_timeout(Duration::from_secs(2)).unwrap(), (0, false));
        // The occupant asks again the moment it finishes, as a zero-interval
        // loop does; the Macros that were already waiting go first.
        drop(first);
        drop(occupy_input_sequence(&runtime, "r1"));
        assert_eq!(order.try_recv().unwrap(), (1, true));
        assert_eq!(order.try_recv().unwrap(), (2, true));
        for waiter in waiting {
            waiter.join().unwrap();
        }
    }

    #[test]
    fn context_loss_during_a_timed_hold_reasserts_the_key_without_waiting_for_the_hold() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        start_timed_hold(&runtime, &receiver, 60_000);

        let replay_runtime = runtime.clone();
        let replay = thread::spawn(move || {
            replay_runtime.reassert_held_keys_after_context_loss(HeldKeyContinuityDispatch {
                operation_id: "continuity-timed-hold",
                role_id: "r1",
                surface_generation: 1,
                document_instance_id: "document-1",
                loss_reason: "hidden",
                loss_revision: 1,
            })
        });
        let reasserted = next_browser_actions(&receiver);
        assert!(matches!(reasserted[0].action, BrowserAction::ReassertHeldKeys));
        runtime.dispatch_results(success_results(reasserted)).unwrap();
        let receipt = replay.join().unwrap().unwrap();
        assert_eq!((receipt.status, receipt.reasserted_key_count), ("reasserted", 1));

        let stopping_runtime = runtime.clone();
        let stopping = thread::spawn(move || stopping_runtime.stop_macro("m1"));
        let released = next_browser_actions(&receiver);
        assert_key_actions_for_roles(&released, "KeyW", "release", &["r1"]);
        runtime.dispatch_results(success_results(released)).unwrap();
        stopping.join().unwrap().unwrap();
        assert!(runtime.shared.inner.lock().unwrap().held_keys.is_empty());
    }

    #[test]
    fn a_role_transfer_only_waits_for_a_timed_hold_that_ends_within_the_stop_bound() {
        let (events, receiver) = mpsc::channel::<Vec<CoreEvent>>();
        let runtime = MacroRuntime::new(Arc::new(move |batch| {
            let _ = events.send(batch);
        }));
        start_timed_hold(&runtime, &receiver, 60_000);

        let transferring_runtime = runtime.clone();
        let (admitted, admission) = mpsc::channel();
        thread::spawn(move || {
            admitted.send(transferring_runtime.begin_role_ownership_transfer("r1"))
        });
        let admission = admission
            .recv_timeout(Duration::from_secs(2))
            .expect("the transfer waited for a one-minute key hold")
            .unwrap();
        // The same terminal path as a key held until the Macro stops.
        assert!(!admission.transfer_started);
        let released = next_browser_actions(&receiver);
        assert_key_actions_for_roles(&released, "KeyW", "release", &["r1"]);
        runtime.dispatch_results(success_results(released)).unwrap();

        let short = Some(Duration::from_secs(1));
        assert!(!RoleInputSequenceAccess::OwnershipTransfer.joins_timed_hold(short));
        assert!(RoleInputSequenceAccess::HeldKeys.joins_timed_hold(short));
        assert!(!RoleInputSequenceAccess::Step.joins_timed_hold(short));
    }
