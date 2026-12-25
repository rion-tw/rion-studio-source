use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use crossbeam_channel::{Receiver, Sender, after, bounded, select};

use crate::{
    domain::macro_shortcut_source_contains,
    error::{CoreError, CoreResult},
    model::{CoreEvent, MacroDefinition, MacroOverlayRequestRecord},
};

const REFRESH_MIN_INTERVAL: Duration = Duration::from_millis(250);

type EventSink = Arc<dyn Fn(Vec<CoreEvent>) + Send + Sync>;

pub fn parse_request(raw: &str) -> CoreResult<MacroOverlayRequestRecord> {
    let request = serde_json::from_str::<MacroOverlayRequestRecord>(raw).map_err(|_| {
        domain(
            "MACRO_OVERLAY_REQUEST_INVALID",
            "Macro overlay request is invalid.",
        )
    })?;
    validate_request(&request)?;
    Ok(request)
}

pub fn available_macros(macros: &[MacroDefinition], role_id: &str) -> Vec<MacroDefinition> {
    let unassigned = macros_with_unassigned_dependency(macros);
    macros
        .iter()
        .filter(|definition| {
            (definition
                .role_ids
                .iter()
                .any(|candidate| candidate == role_id)
                || macro_shortcut_source_contains(
                    &definition.shortcut_source_scope,
                    &definition.role_ids,
                    role_id,
                ))
                && !unassigned.contains(definition.id.as_str())
        })
        .cloned()
        .collect()
}

pub fn shortcut_macro_ids(macros: &[MacroDefinition], role_id: &str) -> Vec<String> {
    let unassigned = macros_with_unassigned_dependency(macros);
    macros
        .iter()
        .filter(|definition| {
            definition.trigger.is_some()
                && macro_shortcut_source_contains(
                    &definition.shortcut_source_scope,
                    &definition.role_ids,
                    role_id,
                )
                && !unassigned.contains(definition.id.as_str())
        })
        .map(|definition| definition.id.clone())
        .collect()
}

pub fn ensure_macro_available(
    macros: &[MacroDefinition],
    role_id: &str,
    macro_id: &str,
) -> CoreResult<()> {
    if macros.iter().any(|definition| {
        definition.id == macro_id
            && (definition
                .role_ids
                .iter()
                .any(|candidate| candidate == role_id)
                || (definition.uses_source_role()
                    && macro_shortcut_source_contains(
                        &definition.shortcut_source_scope,
                        &definition.role_ids,
                        role_id,
                    )))
            && !macros_with_unassigned_dependency(macros).contains(macro_id)
    }) {
        Ok(())
    } else {
        Err(domain(
            "MACRO_ROLE_INVALID",
            "This macro is not assigned to the current role.",
        ))
    }
}

pub fn ensure_macro_shortcut_available(
    macros: &[MacroDefinition],
    role_id: &str,
    macro_id: &str,
) -> CoreResult<()> {
    if shortcut_macro_ids(macros, role_id)
        .iter()
        .any(|candidate| candidate == macro_id)
    {
        Ok(())
    } else {
        Err(domain(
            "MACRO_SHORTCUT_ROLE_INVALID",
            "This macro shortcut is not available to the current role.",
        ))
    }
}

fn validate_request(request: &MacroOverlayRequestRecord) -> CoreResult<()> {
    match request {
        MacroOverlayRequestRecord::Start { macro_id }
        | MacroOverlayRequestRecord::Stop { macro_id } => validate_identifier(macro_id, "macroId"),
        MacroOverlayRequestRecord::Press {
            macro_id,
            shortcut_cycle_id,
        }
        | MacroOverlayRequestRecord::HoldStart {
            macro_id,
            shortcut_cycle_id,
        }
        | MacroOverlayRequestRecord::HoldRelease {
            macro_id,
            shortcut_cycle_id,
        } => {
            validate_identifier(macro_id, "macroId")?;
            validate_identifier(shortcut_cycle_id, "shortcutCycleId")
        }
        MacroOverlayRequestRecord::CopyCoordinate { coordinate } => {
            if coordinate.viewport_width_px == 0
                || coordinate.viewport_height_px == 0
                || coordinate.reference_viewport_width_px == 0
                || coordinate.reference_viewport_height_px == 0
                || coordinate.x_px >= coordinate.viewport_width_px
                || coordinate.y_px >= coordinate.viewport_height_px
                || coordinate.x_reference_px >= coordinate.reference_viewport_width_px
                || coordinate.y_reference_px >= coordinate.reference_viewport_height_px
                || !coordinate.applied_page_zoom.is_finite()
                || coordinate.applied_page_zoom <= 0.0
                || !within_reference_rounding(
                    coordinate.reference_viewport_width_px,
                    coordinate.viewport_width_px,
                    coordinate.applied_page_zoom,
                )
                || !within_reference_rounding(
                    coordinate.reference_viewport_height_px,
                    coordinate.viewport_height_px,
                    coordinate.applied_page_zoom,
                )
                || !within_reference_rounding(
                    coordinate.x_reference_px,
                    coordinate.x_px,
                    coordinate.applied_page_zoom,
                )
                || !within_reference_rounding(
                    coordinate.y_reference_px,
                    coordinate.y_px,
                    coordinate.applied_page_zoom,
                )
                || !valid_percent(coordinate.x_percent)
                || !valid_percent(coordinate.y_percent)
                || !matches!(
                    coordinate.anchor.as_str(),
                    "top-left"
                        | "top-center"
                        | "top-right"
                        | "center-left"
                        | "center"
                        | "center-right"
                        | "bottom-left"
                        | "bottom-center"
                        | "bottom-right"
                )
            {
                return Err(domain(
                    "MACRO_OVERLAY_REQUEST_INVALID",
                    "Macro overlay coordinate is invalid.",
                ));
            }
            Ok(())
        }
        MacroOverlayRequestRecord::MoveToolButton { position } => {
            if position.is_valid() {
                Ok(())
            } else {
                Err(domain(
                    "MACRO_OVERLAY_REQUEST_INVALID",
                    "Macro overlay tool button position is invalid.",
                ))
            }
        }
        MacroOverlayRequestRecord::GameInputContext {
            document_instance_id,
            revision,
            target,
        } => {
            validate_identifier(document_instance_id, "document instance ID")?;
            if *revision == 0 || !matches!(target.as_str(), "game" | "embedded-frame" | "document")
            {
                return Err(domain(
                    "MACRO_OVERLAY_REQUEST_INVALID",
                    "Macro overlay automatic input context is invalid.",
                ));
            }
            Ok(())
        }
        MacroOverlayRequestRecord::TimerClear { timer_id } => {
            validate_identifier(timer_id, "timerId")
        }
        MacroOverlayRequestRecord::Activate
        | MacroOverlayRequestRecord::CoordinateContext
        | MacroOverlayRequestRecord::List
        | MacroOverlayRequestRecord::Open
        | MacroOverlayRequestRecord::TimerStart { .. }
        | MacroOverlayRequestRecord::ToggleCell => Ok(()),
    }
}

fn validate_identifier(value: &str, field: &str) -> CoreResult<()> {
    if value.trim().is_empty() || value.len() > 256 {
        Err(domain(
            "MACRO_OVERLAY_REQUEST_INVALID",
            &format!("Macro overlay {field} is invalid."),
        ))
    } else {
        Ok(())
    }
}

fn valid_percent(value: f64) -> bool {
    value.is_finite() && (0.0..=100.0).contains(&value)
}

fn within_reference_rounding(reference: u32, css: u32, zoom: f64) -> bool {
    (f64::from(reference) - (f64::from(css) * zoom).round()).abs() <= 1.0
}

/// Macros that have no Role to run on, or that call such a Macro at any depth.
fn macros_with_unassigned_dependency(macros: &[MacroDefinition]) -> HashSet<&str> {
    let mut callers = HashMap::<&str, Vec<&str>>::new();
    let mut pending = Vec::new();
    for definition in macros {
        if !definition.uses_source_role() && definition.role_ids.is_empty() {
            pending.push(definition.id.as_str());
        }
        for step in &definition.steps {
            if let crate::model::MacroStepDefinition::Macro { macro_id, .. } = step
                && !step.is_disabled()
            {
                callers.entry(macro_id).or_default().push(&definition.id);
            }
        }
    }
    let mut unassigned = HashSet::new();
    while let Some(macro_id) = pending.pop() {
        if unassigned.insert(macro_id) {
            pending.extend(callers.get(macro_id).into_iter().flatten());
        }
    }
    unassigned
}

pub struct OverlayRefreshRuntime {
    control: Sender<()>,
    invalidation: Sender<Vec<String>>,
    join: Mutex<Option<JoinHandle<()>>>,
    stopped: AtomicBool,
}

impl OverlayRefreshRuntime {
    pub fn start(core_events: Receiver<Vec<CoreEvent>>, events: EventSink) -> CoreResult<Self> {
        let (control, control_receiver) = bounded(1);
        let (invalidation, invalidation_receiver) = bounded(32);
        let (ready_sender, ready_receiver) = bounded(1);
        let join = thread::Builder::new()
            .name("rion-overlay-refresh".to_owned())
            .spawn(move || {
                if ready_sender.send(Ok(())).is_err() {
                    return;
                }
                run_refresh_worker(
                    core_events,
                    control_receiver,
                    invalidation_receiver,
                    events,
                    REFRESH_MIN_INTERVAL,
                );
            })
            .map_err(|error| CoreError::Internal(error.to_string()))?;
        match ready_receiver.recv() {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                let _ = join.join();
                return Err(CoreError::Internal(error));
            }
            Err(_) => {
                let _ = join.join();
                return Err(CoreError::Internal(
                    "overlay refresh worker stopped during startup".to_owned(),
                ));
            }
        }
        Ok(Self {
            control,
            invalidation,
            join: Mutex::new(Some(join)),
            stopped: AtomicBool::new(false),
        })
    }

    pub fn invalidate(&self, role_ids: Vec<String>) {
        let _ = self.invalidation.try_send(role_ids);
    }

    pub fn shutdown(&self) {
        if self.stopped.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = self.control.try_send(());
        if let Ok(mut join) = self.join.lock()
            && let Some(join) = join.take()
        {
            let _ = join.join();
        }
    }
}

impl Drop for OverlayRefreshRuntime {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(Default)]
struct OverlayProjection {
    browser: HashMap<String, String>,
    macros: HashMap<String, String>,
}

#[derive(Default)]
struct PendingRefresh {
    all: bool,
    configuration_changed: bool,
    role_ids: HashSet<String>,
}

impl PendingRefresh {
    fn is_empty(&self) -> bool {
        !self.all && self.role_ids.is_empty()
    }

    fn merge(&mut self, change: ProjectionChange) {
        self.all |= change.all;
        self.configuration_changed |= change.configuration_changed;
        self.role_ids.extend(change.role_ids);
    }

    fn take(&mut self) -> (bool, Vec<String>) {
        let all = self.all;
        let mut role_ids = self.role_ids.drain().collect::<Vec<_>>();
        role_ids.sort();
        self.all = false;
        self.configuration_changed = false;
        (all, role_ids)
    }
}

#[derive(Default)]
struct ProjectionChange {
    all: bool,
    configuration_changed: bool,
    role_ids: HashSet<String>,
}

impl OverlayProjection {
    fn observe(&mut self, events: &[CoreEvent]) -> ProjectionChange {
        let mut change = ProjectionChange::default();
        for event in events {
            match event {
                CoreEvent::StateChanged { .. } => {
                    change.all = true;
                    change.configuration_changed = true;
                }
                CoreEvent::MacroStatuses { reliable, statuses } => {
                    if *reliable {
                        change.all = true;
                    } else {
                        change.role_ids.extend(update_grouped_signatures(
                            &mut self.macros,
                            statuses,
                            |status| &status.role_id,
                        ));
                    }
                }
                CoreEvent::BrowserStatuses { statuses } => {
                    change.role_ids.extend(update_grouped_signatures(
                        &mut self.browser,
                        statuses,
                        |status| &status.role_id,
                    ));
                }
                _ => {}
            }
        }
        change
    }
}

fn update_grouped_signatures<T: serde::Serialize>(
    previous: &mut HashMap<String, String>,
    values: &[T],
    role_id: impl for<'a> Fn(&'a T) -> &'a str,
) -> HashSet<String> {
    let mut grouped = HashMap::<String, Vec<&T>>::new();
    for value in values {
        grouped
            .entry(role_id(value).to_owned())
            .or_default()
            .push(value);
    }
    let next = grouped
        .into_iter()
        .map(|(role_id, mut values)| {
            values.sort_by_key(|value| serde_json::to_string(value).unwrap_or_default());
            (
                role_id,
                serde_json::to_string(&values).unwrap_or_else(|_| "[]".to_owned()),
            )
        })
        .collect::<HashMap<_, _>>();
    let changed = previous
        .keys()
        .chain(next.keys())
        .filter(|role_id| previous.get(*role_id) != next.get(*role_id))
        .cloned()
        .collect::<HashSet<_>>();
    *previous = next;
    changed
}

fn run_refresh_worker(
    core_events: Receiver<Vec<CoreEvent>>,
    control: Receiver<()>,
    invalidation: Receiver<Vec<String>>,
    events: EventSink,
    minimum_interval: Duration,
) {
    let mut projection = OverlayProjection::default();
    let mut pending = PendingRefresh::default();
    let mut last_started = Instant::now()
        .checked_sub(minimum_interval)
        .unwrap_or_else(Instant::now);

    loop {
        if pending.is_empty() {
            select! {
                recv(control) -> _ => break,
                recv(invalidation) -> incoming => {
                    let Ok(role_ids) = incoming else { break };
                    pending.merge(explicit_invalidation(role_ids));
                },
                recv(core_events) -> incoming => {
                    let Ok(incoming) = incoming else { break };
                    pending.merge(projection.observe(&incoming));
                }
            }
        } else {
            // Shortcut configuration is authoritative input state, not a badge animation.
            // Its exact StateChanged event bypasses presentation coalescing.
            let remaining = if pending.configuration_changed {
                Duration::ZERO
            } else {
                minimum_interval.saturating_sub(last_started.elapsed())
            };
            if remaining.is_zero() {
                flush_refresh(&mut pending, &events);
                last_started = Instant::now();
                continue;
            }
            select! {
                recv(control) -> _ => break,
                recv(invalidation) -> incoming => {
                    let Ok(role_ids) = incoming else { break };
                    pending.merge(explicit_invalidation(role_ids));
                },
                recv(core_events) -> incoming => {
                    let Ok(incoming) = incoming else { break };
                    pending.merge(projection.observe(&incoming));
                },
                recv(after(remaining)) -> _ => {
                    flush_refresh(
                        &mut pending,
                        &events,
                    );
                    last_started = Instant::now();
                }
            }
        }
    }
}

fn explicit_invalidation(role_ids: Vec<String>) -> ProjectionChange {
    if role_ids.is_empty() {
        return ProjectionChange {
            all: true,
            configuration_changed: false,
            role_ids: HashSet::new(),
        };
    }
    ProjectionChange {
        all: false,
        configuration_changed: false,
        role_ids: role_ids.into_iter().collect(),
    }
}

fn flush_refresh(pending: &mut PendingRefresh, events: &EventSink) {
    let (all, role_ids) = pending.take();
    let event_role_ids = if all { Vec::new() } else { role_ids.clone() };
    events(vec![CoreEvent::OverlayChanged {
        role_ids: event_role_ids,
    }]);
}

fn domain(code: &'static str, message: &str) -> CoreError {
    CoreError::Domain {
        code,
        message: message.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{
        MacroLastClick, MacroRepeat, MacroRunStatus, MacroShortcutSourceScope, MacroStepDefinition,
        MacroTrigger,
    };

    fn definition(id: &str, role_ids: &[&str], steps: Vec<MacroStepDefinition>) -> MacroDefinition {
        MacroDefinition {
            execution_mode: None,
            id: id.to_owned(),
            enabled: true,
            activation_mode: None,
            name: id.to_owned(),
            role_ids: role_ids
                .iter()
                .map(|role_id| (*role_id).to_owned())
                .collect(),
            shortcut_source_scope: Default::default(),
            trigger: None,
            repeat: MacroRepeat::Once,
            steps,
        }
    }

    #[test]
    fn validates_requests_and_filters_unassigned_dependency_graphs() {
        assert!(parse_request(r#"{"type":"activate"}"#).is_ok());
        assert!(parse_request(r#"{"type":"coordinate-context"}"#).is_ok());
        assert!(parse_request(r#"{"type":"list"}"#).is_ok());
        assert!(matches!(
            parse_request(r#"{"type":"move-tool-button","xBasisPoints":0,"yBasisPoints":10000}"#),
            Ok(MacroOverlayRequestRecord::MoveToolButton { position })
                if position.x_basis_points == 0 && position.y_basis_points == 10_000
        ));
        for invalid in [
            r#"{"type":"move-tool-button","xBasisPoints":10001,"yBasisPoints":0}"#,
            r#"{"type":"move-tool-button","xBasisPoints":-1,"yBasisPoints":0}"#,
            r#"{"type":"move-tool-button","xBasisPoints":0.5,"yBasisPoints":0}"#,
            r#"{"type":"move-tool-button","xBasisPoints":0}"#,
        ] {
            assert!(parse_request(invalid).is_err(), "{invalid}");
        }
        assert!(parse_request(r#"{"type":"copy-coordinate","anchor":"top-left","appliedPageZoom":0.75,"referenceViewportHeightPx":75,"referenceViewportWidthPx":75,"xPercent":12,"xPx":12,"xReferencePx":9,"viewportHeightPx":100,"viewportWidthPx":100,"yPercent":45,"yPx":45,"yReferencePx":34}"#).is_ok());
        assert!(
            parse_request(r#"{"type":"hold-release","macroId":"m","shortcutCycleId":" "}"#)
                .is_err()
        );
        assert!(parse_request(r#"{"type":"copy-coordinate","xPercent":1,"xPx":10,"viewportHeightPx":10,"viewportWidthPx":10,"yPercent":1,"yPx":1}"#).is_err());
        {
            assert!(
                parse_request(
                    r#"{"type":"copy-coordinate","xPercent":12,"xPx":123,"yPercent":45,"yPx":-1}"#
                )
                .is_err()
            );
        };
        {
            assert!(parse_request(
                r#"{"type":"copy-coordinate","viewportWidthPx":500,"viewportHeightPx":500,"xPercent":101,"xPx":123,"yPercent":45,"yPx":456}"#
            )
            .is_err());
        };
        {
            assert!(parse_request(
                r#"{"type":"copy-coordinate","viewportWidthPx":500,"viewportHeightPx":500,"xPercent":12,"xPx":123.5,"yPercent":45,"yPx":456}"#
            )
            .is_err());
        };
        {
            assert!(parse_request(
                r#"{"type":"copy-coordinate","viewportWidthPx":100,"viewportHeightPx":100,"xPercent":12,"xPx":100,"yPercent":45,"yPx":45}"#
            )
            .is_err());
        };
        {
            assert!(parse_request(
                r#"{"type":"copy-coordinate","viewportWidthPx":0,"viewportHeightPx":100,"xPercent":12,"xPx":0,"yPercent":45,"yPx":45}"#
            )
            .is_err());
        };

        let macros = vec![
            definition(
                "root",
                &["role-1"],
                vec![MacroStepDefinition::Macro {
                    disabled: None,
                    id: "step-1".to_owned(),
                    macro_id: "dependency".to_owned(),
                    call_mode: None,
                }],
            ),
            definition("dependency", &[], Vec::new()),
        ];
        {
            assert!(available_macros(&macros, "role-1").is_empty());
        };
        {
            assert_eq!(
                ensure_macro_available(&macros, "role-1", "root")
                    .unwrap_err()
                    .code(),
                "MACRO_ROLE_INVALID"
            );
        };
    }

    #[test]
    fn exposes_external_shortcut_sources_without_granting_local_execution_actions() {
        let mut controlled = definition("controlled", &["executor"], Vec::new());
        controlled.shortcut_source_scope = MacroShortcutSourceScope::SelectedRoles {
            role_ids: vec!["controller".to_owned()],
        };
        controlled.trigger = Some(MacroTrigger::Keyboard {
            code: "F2".to_owned(),
            ctrl: false,
            alt: false,
            shift: false,
            meta: false,
        });
        let macros = vec![controlled];

        assert_eq!(available_macros(&macros, "controller").len(), 1);
        assert_eq!(
            shortcut_macro_ids(&macros, "controller"),
            vec!["controlled"]
        );
        assert!(ensure_macro_shortcut_available(&macros, "controller", "controlled").is_ok());
        assert!(ensure_macro_available(&macros, "controller", "controlled").is_err());
        assert_eq!(available_macros(&macros, "unrelated").len(), 0);
    }

    #[test]
    fn projects_only_roles_with_changed_macro_presentation() {
        let mut projection = OverlayProjection::default();
        let status = MacroRunStatus {
            role_id: "role-1".to_owned(),
            macro_id: "macro-1".to_owned(),
            state: "running".to_owned(),
            iteration: Some(0),
            last_click: None,
            started_at: "2026-01-01T00:00:00Z".to_owned(),
            updated_at: "2026-01-01T00:00:00Z".to_owned(),
            error: None,
        };
        let first = projection.observe(&[CoreEvent::MacroStatuses {
            reliable: true,
            statuses: vec![status.clone()],
        }]);
        assert!(first.all);
        assert!(first.role_ids.is_empty());
        assert!(
            projection
                .observe(&[CoreEvent::MacroStatuses {
                    reliable: true,
                    statuses: vec![status.clone()],
                }])
                .all
        );
        let mut clicked = status;
        clicked.last_click = Some(MacroLastClick {
            sequence: 1,
            step_id: "click-1".to_owned(),
        });
        {
            assert_eq!(
                projection
                    .observe(&[CoreEvent::MacroStatuses {
                        reliable: false,
                        statuses: vec![clicked],
                    }])
                    .role_ids,
                HashSet::from(["role-1".to_owned()])
            );
        };
    }

    #[test]
    fn coalesces_and_rate_limits_refresh_bursts() {
        let (core_sender, core_receiver) = bounded(32);
        let (output_sender, output_receiver) = std::sync::mpsc::channel();
        let starts = Arc::new(Mutex::new(Vec::<Instant>::new()));
        let starts_output = Arc::clone(&starts);
        let events: EventSink = Arc::new(move |events| {
            if events
                .iter()
                .any(|event| matches!(event, CoreEvent::OverlayChanged { .. }))
            {
                starts_output.lock().unwrap().push(Instant::now());
                let _ = output_sender.send(());
            }
        });
        let runtime = OverlayRefreshRuntime::start(core_receiver, events).unwrap();

        runtime.invalidate(vec!["role-1".to_owned()]);
        output_receiver
            .recv_timeout(Duration::from_secs(2))
            .unwrap();
        for _ in 0..20 {
            runtime.invalidate(vec!["role-1".to_owned()]);
        }
        output_receiver
            .recv_timeout(Duration::from_secs(2))
            .unwrap();
        thread::sleep(Duration::from_millis(300));
        {
            let starts = starts.lock().unwrap();
            assert_eq!(REFRESH_MIN_INTERVAL, Duration::from_millis(250));
            assert!(starts[1].duration_since(starts[0]) >= Duration::from_millis(240));
        };
        drop(core_sender);
        runtime.shutdown();
    }
}

#[cfg(test)]
#[path = "overlay_configuration_tests.rs"]
mod configuration_tests;
