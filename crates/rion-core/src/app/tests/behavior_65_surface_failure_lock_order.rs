#[test]
fn surface_failure_report_waits_for_reload_admission_before_taking_the_authority_barrier() {
    let (_directory, core) = core_for_runtime_contract("darwin", 23);
    core.invoke(CoreCommand::BrowserRuntimeRegister {
        registration: chromium_registration("darwin", true),
    })
    .unwrap();
    let seed = seed_controlled_role_reload(&core, "surface-failure-lock-order");
    core.apply_runtime_intent(crate::RuntimeIntent::BeginTabActivation {
        operation_id: crate::OperationId::new("surface-failure-lock-order-attempt").unwrap(),
        tab_id: crate::RuntimeTabId::new(seed.tab_id.clone()).unwrap(),
        window_id: seed.window_id.clone(),
    })
    .unwrap();
    let owner = core
        .browser_runtime
        .snapshot()
        .unwrap()
        .browser_runtime
        .roles
        .into_iter()
        .find(|role| role.role_id == seed.role_ids[0])
        .unwrap()
        .owner;

    // A tab hide owns reload admission and is about to commit its topology.
    let admission = core
        .supersede_controlled_role_reloads(&seed.role_ids, "tabHide")
        .unwrap();
    let (started_sender, started_receiver) = bounded::<()>(1);
    let failing_core = Arc::clone(&core);
    let failing_role_id = seed.role_ids[0].clone();
    let failure = thread::spawn(move || {
        started_sender.send(()).unwrap();
        failing_core.report_crashed_system_surface(
            &failing_role_id,
            Some("surface.navigation-failed"),
            Some(&owner.tab_id),
            Some(owner.generation),
        )
    });
    started_receiver.recv().unwrap();
    thread::sleep(Duration::from_millis(100));

    let (committed_sender, committed_receiver) = bounded::<()>(1);
    let barrier = core.runtime_authority_barrier();
    let commit = thread::spawn(move || {
        drop(barrier.write().unwrap());
        committed_sender.send(()).unwrap();
    });
    let committed = committed_receiver.recv_timeout(Duration::from_secs(2));
    drop(admission);
    assert!(
        committed.is_ok(),
        "the admitted topology mutation must still reach the authority barrier"
    );
    commit.join().unwrap();
    // Projection needs a native owner this test does not provide, so only the
    // Core-owned failure evidence is asserted.
    core.shutdown();
    let outcome = failure.join().unwrap();
    assert_eq!(
        core.browser_runtime_issues
            .read()
            .unwrap()
            .get(&seed.role_ids[0])
            .copied(),
        Some(crate::model::BrowserRuntimeFailureReason::RuntimeCrashed),
        "{outcome:?}"
    );
}
