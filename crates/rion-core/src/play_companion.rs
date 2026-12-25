//! Play time, break reminders and in-game countdowns.
//!
//! Core's own Role status events start and end play time. The two deadlines
//! here are the product itself (a countdown a person asked for, a reminder
//! after continuous play); neither ever decides runtime state.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{Arc, Mutex, MutexGuard},
    thread::{self, JoinHandle},
    time::Duration,
};

use chrono::{
    DateTime, Days, Local, NaiveDate, NaiveTime, SecondsFormat, TimeDelta, TimeZone, Utc,
};
use crossbeam_channel::{Receiver, Sender, after, bounded, never, select};
use serde::{Deserialize, Serialize};

use crate::{
    CoreError, CoreResult,
    model::{
        BrowserRoleStatusRecord, CoreEvent, PlayTimeRoleRecord, PlayTimeSummaryRecord,
        PlayTimeTotalsRecord, RoleTimerRecord,
    },
};

type EventSink = Arc<dyn Fn(Vec<CoreEvent>) + Send + Sync>;
type LedgerStore = Arc<dyn Fn(&PlayTimeLedger) + Send + Sync>;

const MAX_TIMERS_PER_ROLE: usize = 8;
const TIMER_SECONDS: std::ops::RangeInclusive<u32> = 10..=24 * 60 * 60;
/// Daily detail kept per Role; totals keep counting after a day is dropped.
const RETAINED_DAYS: u64 = 31;
const WEEK_DAYS: u64 = 7;

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlayTimeLedger {
    #[serde(default)]
    overall: PlayTimeEntry,
    #[serde(default)]
    roles: BTreeMap<String, PlayTimeEntry>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayTimeEntry {
    #[serde(default)]
    total_ms: u64,
    #[serde(default)]
    days: BTreeMap<NaiveDate, u64>,
}

impl PlayTimeEntry {
    fn add<Zone: TimeZone>(&mut self, zone: &Zone, start: DateTime<Utc>, end: DateTime<Utc>) {
        let mut start = start;
        while start < end {
            let day = start.with_timezone(zone).date_naive();
            let segment_end = next_local_midnight(zone, day)
                .filter(|midnight| *midnight > start)
                .map_or(end, |midnight| midnight.min(end));
            let elapsed = (segment_end - start).num_milliseconds().max(0) as u64;
            self.total_ms = self.total_ms.saturating_add(elapsed);
            let recorded = self.days.entry(day).or_default();
            *recorded = recorded.saturating_add(elapsed);
            start = segment_end;
        }
        let Some(oldest) = self
            .days
            .last_key_value()
            .and_then(|(latest, _)| latest.checked_sub_days(Days::new(RETAINED_DAYS - 1)))
        else {
            return;
        };
        self.days.retain(|day, _| *day >= oldest);
    }

    fn totals(&self, today: NaiveDate) -> PlayTimeTotalsRecord {
        let first = today
            .checked_sub_days(Days::new(WEEK_DAYS - 1))
            .unwrap_or(today);
        PlayTimeTotalsRecord {
            today_ms: self.days.get(&today).copied().unwrap_or_default(),
            week_ms: self
                .days
                .range(first..=today)
                .map(|(_, elapsed)| elapsed)
                .sum(),
            total_ms: self.total_ms,
        }
    }
}

fn next_local_midnight<Zone: TimeZone>(zone: &Zone, day: NaiveDate) -> Option<DateTime<Utc>> {
    let midnight = day.checked_add_days(Days::new(1))?.and_time(NaiveTime::MIN);
    zone.from_local_datetime(&midnight)
        .earliest()
        .map(|midnight| midnight.with_timezone(&Utc))
}

struct RoleTimer {
    record: RoleTimerRecord,
    ends_at: DateTime<Utc>,
}

#[derive(Default)]
struct CompanionState {
    ledger: PlayTimeLedger,
    /// Roles whose page is running, and the instant already accounted for.
    running: HashMap<String, DateTime<Utc>>,
    playing_since: Option<DateTime<Utc>>,
    suspended: bool,
    reminder: Option<TimeDelta>,
    next_reminder: Option<DateTime<Utc>>,
    timers: Vec<RoleTimer>,
}

impl CompanionState {
    /// Applies the current running set. Returns true once play time was settled.
    fn observe<Zone: TimeZone>(
        &mut self,
        zone: &Zone,
        role_ids: HashSet<String>,
        now: DateTime<Utc>,
    ) -> bool {
        let ended = self
            .running
            .keys()
            .filter(|role_id| !role_ids.contains(*role_id))
            .cloned()
            .collect::<Vec<_>>();
        for role_id in &ended {
            if let Some(since) = self.running.remove(role_id) {
                self.ledger
                    .roles
                    .entry(role_id.clone())
                    .or_default()
                    .add(zone, since, now);
            }
        }
        for role_id in role_ids {
            self.running.entry(role_id).or_insert(now);
        }
        if self.running.is_empty() {
            if let Some(since) = self.playing_since.take() {
                self.ledger.overall.add(zone, since, now);
            }
            self.next_reminder = None;
        } else if self.playing_since.is_none() {
            self.playing_since = Some(now);
            self.schedule_reminder(now);
        }
        !ended.is_empty()
    }

    /// Books every open interval up to `now` and keeps the Roles running.
    fn settle<Zone: TimeZone>(&mut self, zone: &Zone, now: DateTime<Utc>) {
        if self.suspended {
            return;
        }
        for (role_id, since) in &mut self.running {
            self.ledger
                .roles
                .entry(role_id.clone())
                .or_default()
                .add(zone, *since, now);
            *since = now;
        }
        if let Some(since) = &mut self.playing_since {
            self.ledger.overall.add(zone, *since, now);
            *since = now;
        }
    }

    fn set_suspended<Zone: TimeZone>(&mut self, zone: &Zone, suspended: bool, now: DateTime<Utc>) {
        if self.suspended == suspended {
            return;
        }
        if suspended {
            self.settle(zone, now);
            self.next_reminder = None;
        } else {
            self.running.values_mut().for_each(|since| *since = now);
            if let Some(since) = &mut self.playing_since {
                *since = now;
            }
        }
        self.suspended = suspended;
        if !suspended {
            // Sleeping already was a break, so continuous play starts over.
            self.schedule_reminder(now);
        }
    }

    fn schedule_reminder(&mut self, now: DateTime<Utc>) {
        self.next_reminder = self
            .reminder
            .filter(|_| self.playing_since.is_some() && !self.suspended)
            .map(|interval| now + interval);
    }

    fn next_deadline(&self) -> Option<DateTime<Utc>> {
        self.timers
            .iter()
            .filter(|timer| !timer.record.elapsed)
            .map(|timer| timer.ends_at)
            .chain(self.next_reminder)
            .min()
    }

    fn take_due(&mut self, now: DateTime<Utc>) -> Vec<CoreEvent> {
        let mut events = Vec::new();
        let mut role_ids = Vec::new();
        for timer in &mut self.timers {
            if timer.record.elapsed || timer.ends_at > now {
                continue;
            }
            timer.record.elapsed = true;
            role_ids.push(timer.record.role_id.clone());
            events.push(CoreEvent::RoleTimerElapsed {
                timer: timer.record.clone(),
            });
        }
        if !role_ids.is_empty() {
            role_ids.sort();
            role_ids.dedup();
            events.push(CoreEvent::OverlayChanged { role_ids });
        }
        if let (Some(due), Some(interval)) = (self.next_reminder, self.reminder)
            && due <= now
        {
            events.push(CoreEvent::PlayBreakReminder {
                minutes: interval.num_minutes().max(0) as u32,
            });
            self.next_reminder = Some(now + interval);
        }
        events
    }
}

struct Shared {
    state: Mutex<CompanionState>,
    events: EventSink,
    store: LedgerStore,
}

impl Shared {
    fn lock(&self) -> CoreResult<MutexGuard<'_, CompanionState>> {
        self.state
            .lock()
            .map_err(|_| CoreError::Internal("play companion lock poisoned".to_owned()))
    }

    fn save(&self) {
        let ledger = self.lock().map(|state| state.ledger.clone());
        if let Ok(ledger) = ledger {
            (self.store)(&ledger);
        }
    }
}

pub(crate) struct PlayCompanion {
    shared: Arc<Shared>,
    wake: Sender<()>,
    stop: Sender<()>,
    join: Mutex<Option<JoinHandle<()>>>,
}

impl PlayCompanion {
    pub(crate) fn start(
        core_events: Receiver<Vec<CoreEvent>>,
        events: EventSink,
        ledger: PlayTimeLedger,
        store: LedgerStore,
        break_reminder_minutes: Option<u32>,
    ) -> CoreResult<Self> {
        let shared = Arc::new(Shared {
            state: Mutex::new(CompanionState {
                ledger,
                reminder: break_reminder_minutes.map(|minutes| TimeDelta::minutes(minutes.into())),
                ..CompanionState::default()
            }),
            events,
            store,
        });
        let (wake, wake_receiver) = bounded(1);
        let (stop, stop_receiver) = bounded(1);
        let worker = Arc::clone(&shared);
        let join = thread::Builder::new()
            .name("rion-play-companion".to_owned())
            .spawn(move || run_worker(&worker, &core_events, &wake_receiver, &stop_receiver))
            .map_err(|error| CoreError::Internal(error.to_string()))?;
        Ok(Self {
            shared,
            wake,
            stop,
            join: Mutex::new(Some(join)),
        })
    }

    pub(crate) fn start_timer(&self, role_id: &str, seconds: u32) -> CoreResult<RoleTimerRecord> {
        if !TIMER_SECONDS.contains(&seconds) {
            return Err(CoreError::InvalidInput(
                "The timer duration is invalid.".to_owned(),
            ));
        }
        let ends_at = Utc::now() + TimeDelta::seconds(seconds.into());
        let record = RoleTimerRecord {
            id: uuid::Uuid::new_v4().to_string(),
            role_id: role_id.to_owned(),
            duration_seconds: seconds,
            ends_at: ends_at.to_rfc3339_opts(SecondsFormat::Millis, true),
            elapsed: false,
        };
        {
            let mut state = self.shared.lock()?;
            let owned = state
                .timers
                .iter()
                .filter(|timer| timer.record.role_id == role_id)
                .count();
            if owned >= MAX_TIMERS_PER_ROLE {
                let finished = state
                    .timers
                    .iter()
                    .position(|timer| timer.record.role_id == role_id && timer.record.elapsed)
                    .ok_or_else(|| CoreError::Domain {
                        code: "ROLE_TIMER_LIMIT",
                        message: "This role already has the maximum number of timers.".to_owned(),
                    })?;
                state.timers.remove(finished);
            }
            state.timers.push(RoleTimer {
                record: record.clone(),
                ends_at,
            });
        }
        self.changed(role_id);
        Ok(record)
    }

    /// Dismissing a timer that already left is an ordinary no-op.
    pub(crate) fn clear_timer(&self, role_id: &str, timer_id: &str) -> CoreResult<()> {
        self.shared
            .lock()?
            .timers
            .retain(|timer| timer.record.role_id != role_id || timer.record.id != timer_id);
        self.changed(role_id);
        Ok(())
    }

    pub(crate) fn timers(&self, role_id: &str) -> CoreResult<Vec<RoleTimerRecord>> {
        Ok(self
            .shared
            .lock()?
            .timers
            .iter()
            .filter(|timer| timer.record.role_id == role_id)
            .map(|timer| timer.record.clone())
            .collect())
    }

    pub(crate) fn set_break_reminder(&self, minutes: Option<u32>) -> CoreResult<()> {
        {
            let mut state = self.shared.lock()?;
            let reminder = minutes.map(|minutes| TimeDelta::minutes(minutes.into()));
            if state.reminder == reminder {
                return Ok(());
            }
            state.reminder = reminder;
            state.schedule_reminder(Utc::now());
        }
        self.wake();
        Ok(())
    }

    pub(crate) fn set_suspended(&self, suspended: bool) -> CoreResult<()> {
        self.shared
            .lock()?
            .set_suspended(&Local, suspended, Utc::now());
        if suspended {
            self.shared.save();
        }
        // A monotonic wait may have stood still while the computer slept.
        self.wake();
        Ok(())
    }

    pub(crate) fn summary(&self) -> CoreResult<PlayTimeSummaryRecord> {
        let mut state = self.shared.lock()?;
        let now = Utc::now();
        state.settle(&Local, now);
        let today = now.with_timezone(&Local).date_naive();
        Ok(PlayTimeSummaryRecord {
            overall: state.ledger.overall.totals(today),
            roles: state
                .ledger
                .roles
                .iter()
                .map(|(role_id, entry)| PlayTimeRoleRecord {
                    role_id: role_id.clone(),
                    totals: entry.totals(today),
                })
                .collect(),
        })
    }

    /// Books open play time and stops. The state database must still be open.
    pub(crate) fn shutdown(&self) {
        let join = self.join.lock().ok().and_then(|mut join| join.take());
        if let Some(join) = join {
            let _ = self.stop.try_send(());
            let _ = join.join();
        }
    }

    fn changed(&self, role_id: &str) {
        (self.shared.events)(vec![CoreEvent::OverlayChanged {
            role_ids: vec![role_id.to_owned()],
        }]);
        self.wake();
    }

    fn wake(&self) {
        // One pending wake already covers every state change made before it.
        let _ = self.wake.try_send(());
    }
}

impl Drop for PlayCompanion {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn running_role_ids(statuses: &[BrowserRoleStatusRecord]) -> HashSet<String> {
    statuses
        .iter()
        .filter(|status| status.state == "running" && status.issue_reason.is_none())
        .map(|status| status.role_id.clone())
        .collect()
}

fn run_worker(
    shared: &Shared,
    core_events: &Receiver<Vec<CoreEvent>>,
    wake: &Receiver<()>,
    stop: &Receiver<()>,
) {
    loop {
        let Ok(deadline) = shared.lock().map(|state| state.next_deadline()) else {
            return;
        };
        let expiry = deadline.map_or_else(never, |deadline| {
            after((deadline - Utc::now()).to_std().unwrap_or(Duration::ZERO))
        });
        select! {
            recv(stop) -> _ => {
                if let Ok(mut state) = shared.lock() {
                    state.settle(&Local, Utc::now());
                }
                shared.save();
                return;
            }
            recv(wake) -> _ => {}
            recv(expiry) -> _ => {}
            recv(core_events) -> incoming => {
                let Ok(incoming) = incoming else { return };
                let statuses = incoming.iter().rev().find_map(|event| match event {
                    CoreEvent::BrowserStatuses { statuses } => Some(statuses),
                    _ => None,
                });
                if let Some(statuses) = statuses {
                    let settled = shared.lock().is_ok_and(|mut state| {
                        state.observe(&Local, running_role_ids(statuses), Utc::now())
                    });
                    if settled {
                        shared.save();
                    }
                }
            }
        }
        let due = shared
            .lock()
            .map(|mut state| state.take_due(Utc::now()))
            .unwrap_or_default();
        if !due.is_empty() {
            (shared.events)(due);
        }
    }
}

#[cfg(test)]
mod tests;
