use chrono::FixedOffset;

use super::*;

fn instant(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .unwrap()
        .with_timezone(&Utc)
}

fn taipei() -> FixedOffset {
    FixedOffset::east_opt(8 * 60 * 60).unwrap()
}

fn roles(ids: &[&str]) -> HashSet<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}

const MINUTE_MS: u64 = 60_000;

#[test]
fn parallel_roles_count_once_overall_and_split_at_local_midnight() {
    let zone = taipei();
    let mut state = CompanionState::default();
    // 23:30 local on the 24th until 00:30 local on the 25th.
    assert!(!state.observe(&zone, roles(&["a", "b"]), instant("2026-12-24T15:30:00Z")));
    assert!(state.observe(&zone, roles(&["b"]), instant("2026-12-24T16:10:00Z")));
    assert!(state.observe(&zone, HashSet::new(), instant("2026-12-24T16:30:00Z")));

    let today = NaiveDate::from_ymd_opt(2026, 12, 25).unwrap();
    let overall = state.ledger.overall.totals(today);
    assert_eq!(overall.today_ms, 30 * MINUTE_MS);
    assert_eq!(overall.week_ms, 60 * MINUTE_MS);
    assert_eq!(
        state.ledger.roles["a"].totals(today).today_ms,
        10 * MINUTE_MS
    );
    assert_eq!(
        state.ledger.roles["b"].totals(today).total_ms,
        60 * MINUTE_MS
    );
    let stored = serde_json::to_value(&state.ledger).unwrap();
    assert_eq!(
        serde_json::from_value::<PlayTimeLedger>(stored).unwrap(),
        state.ledger
    );
}

#[test]
fn old_days_leave_the_detail_but_stay_in_the_total() {
    let zone = taipei();
    let mut entry = PlayTimeEntry::default();
    entry.add(
        &zone,
        instant("2026-11-01T02:00:00Z"),
        instant("2026-11-01T03:00:00Z"),
    );
    entry.add(
        &zone,
        instant("2026-12-25T02:00:00Z"),
        instant("2026-12-25T02:01:00Z"),
    );
    assert_eq!(entry.days.len(), 1);
    assert_eq!(entry.total_ms, 61 * MINUTE_MS);
}

#[test]
fn sleep_is_not_play_time_and_restarts_the_break_reminder() {
    let zone = taipei();
    let mut state = CompanionState {
        reminder: Some(TimeDelta::minutes(60)),
        ..CompanionState::default()
    };
    state.observe(&zone, roles(&["a"]), instant("2026-12-25T02:00:00Z"));
    assert_eq!(state.next_deadline(), Some(instant("2026-12-25T03:00:00Z")));
    state.set_suspended(&zone, true, instant("2026-12-25T02:30:00Z"));
    assert_eq!(state.next_deadline(), None);
    state.set_suspended(&zone, false, instant("2026-12-25T09:00:00Z"));
    assert_eq!(state.next_deadline(), Some(instant("2026-12-25T10:00:00Z")));

    assert!(state.take_due(instant("2026-12-25T09:59:59Z")).is_empty());
    assert!(matches!(
        state.take_due(instant("2026-12-25T10:00:00Z")).as_slice(),
        [CoreEvent::PlayBreakReminder { minutes: 60 }]
    ));
    assert_eq!(state.next_deadline(), Some(instant("2026-12-25T11:00:00Z")));

    state.observe(&zone, HashSet::new(), instant("2026-12-25T10:30:00Z"));
    assert_eq!(state.next_deadline(), None);
    assert_eq!(state.ledger.overall.total_ms, 120 * MINUTE_MS);
}

type StartedCompanion = (
    PlayCompanion,
    Sender<Vec<CoreEvent>>,
    Receiver<Vec<CoreEvent>>,
    Receiver<PlayTimeLedger>,
);

fn companion(ledger: PlayTimeLedger) -> StartedCompanion {
    let (core_sender, core_receiver) = bounded(8);
    let (event_sender, event_receiver) = bounded(32);
    let (saved_sender, saved_receiver) = bounded(32);
    let companion = PlayCompanion::start(
        core_receiver,
        Arc::new(move |events| event_sender.send(events).unwrap()),
        ledger,
        Arc::new(move |ledger| saved_sender.send(ledger.clone()).unwrap()),
        None,
    )
    .unwrap();
    (companion, core_sender, event_receiver, saved_receiver)
}

#[test]
fn an_elapsed_timer_stays_until_dismissed_and_reports_once() {
    let (companion, _core, events, _saved) = companion(PlayTimeLedger::default());
    assert!(companion.start_timer("a", 9).is_err());
    assert!(companion.start_timer("a", 86_401).is_err());
    let timer = companion.start_timer("a", 600).unwrap();
    assert!(
        matches!(events.recv().unwrap().as_slice(), [CoreEvent::OverlayChanged { role_ids }] if role_ids == &["a"])
    );
    {
        let mut state = companion.shared.lock().unwrap();
        state.timers[0].ends_at = Utc::now();
    }
    companion.wake();
    let due = events.recv().unwrap();
    assert!(
        matches!(&due[0], CoreEvent::RoleTimerElapsed { timer: elapsed } if elapsed.id == timer.id && elapsed.elapsed)
    );
    assert!(matches!(&due[1], CoreEvent::OverlayChanged { .. }));
    assert!(companion.timers("a").unwrap()[0].elapsed);
    assert!(companion.timers("b").unwrap().is_empty());

    companion.clear_timer("b", &timer.id).unwrap();
    assert_eq!(companion.timers("a").unwrap().len(), 1);
    companion.clear_timer("a", &timer.id).unwrap();
    assert!(companion.timers("a").unwrap().is_empty());
}

#[test]
fn a_full_timer_list_replaces_only_a_finished_timer() {
    let (companion, _core, _events, _saved) = companion(PlayTimeLedger::default());
    for _ in 0..MAX_TIMERS_PER_ROLE {
        companion.start_timer("a", 600).unwrap();
    }
    assert!(matches!(
        companion.start_timer("a", 600),
        Err(CoreError::Domain {
            code: "ROLE_TIMER_LIMIT",
            ..
        })
    ));
    companion.start_timer("b", 600).unwrap();
    companion.shared.lock().unwrap().timers[3].record.elapsed = true;
    companion.start_timer("a", 600).unwrap();
    assert!(
        companion
            .timers("a")
            .unwrap()
            .iter()
            .all(|timer| !timer.elapsed)
    );
}

#[test]
fn shutdown_saves_play_time_that_is_still_running() {
    let (companion, _core, _events, saved) = companion(PlayTimeLedger::default());
    {
        let mut state = companion.shared.lock().unwrap();
        let started = Utc::now() - TimeDelta::minutes(5);
        state.observe(&Local, roles(&["a"]), started);
    }
    companion.shutdown();
    companion.shutdown();
    let ledger = saved.recv().unwrap();
    assert!(ledger.roles["a"].total_ms >= 5 * MINUTE_MS);
    assert!(ledger.overall.total_ms >= 5 * MINUTE_MS);
    assert!(saved.try_recv().is_err());
}
