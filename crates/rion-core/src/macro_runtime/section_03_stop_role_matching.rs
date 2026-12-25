impl MacroRuntime {
    fn emit_statuses(&self) {
        emit_statuses(&self.shared, true);
    }
}

fn execute_macro(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    macro_id: &str,
    roles: &[String],
    mut ancestry: Vec<String>,
    single_iteration: bool,
) -> Result<(), String> {
    check_cancelled(context)?;
    if ancestry.iter().any(|id| id == macro_id) {
        return Err("macro dependency cycle detected while running".to_owned());
    }
    let definition = context
        .macros
        .get(macro_id)
        .ok_or_else(|| format!("called macro was not found: {macro_id}"))?;
    if !definition.enabled {
        return Err(DISABLED_MACRO_MESSAGE.to_owned());
    }
    ancestry.push(macro_id.to_owned());
    let ancestry = ancestry.as_slice();
    let results = thread::scope(|scope| {
        roles
            .iter()
            .map(|role_id| {
                scope.spawn(move || {
                    let result = execute_macro_role(
                        shared,
                        context,
                        definition,
                        role_id,
                        roles,
                        ancestry,
                        single_iteration,
                    );
                    if result.is_err() && !context.control.cancelled.load(Ordering::Acquire) {
                        if let Ok(mut failed_role_id) = context.control.failed_role_id.lock()
                            && failed_role_id.is_none()
                        {
                            *failed_role_id = Some(role_id.clone());
                        }
                        cancel_control(&context.control);
                    }
                    result
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|worker| {
                worker
                    .join()
                    .unwrap_or_else(|_| Err("macro role worker panicked".to_owned()))
            })
            .collect::<Vec<_>>()
    });
    let mut first_error = None;
    for result in results {
        if let Err(error) = result {
            let is_cancellation = error == "macro run cancelled";
            if first_error.is_none()
                || first_error
                    .as_deref()
                    .is_some_and(|current| current == "macro run cancelled" && !is_cancellation)
            {
                first_error = Some(error);
            }
        }
    }
    if let Some(error) = first_error {
        return Err(error);
    }
    emit_statuses(shared, true);
    Ok(())
}

fn execute_macro_role(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    definition: &MacroDefinition,
    role_id: &str,
    invocation_role_ids: &[String],
    ancestry: &[String],
    single_iteration: bool,
) -> Result<(), String> {
    let mut held_keys = Vec::new();
    let enabled_steps = definition
        .steps
        .iter()
        .filter(|step| !step.is_disabled())
        .collect::<Vec<_>>();
    let dispatches_input = enabled_steps.iter().any(|step| {
        !matches!(
            step,
            MacroStepDefinition::Delay { .. } | MacroStepDefinition::Macro { .. }
        )
    });
    let execution = (|| {
        wait_cancelable_for_role(context, role_id, context.settings.startup_delay_ms)?;
        begin_loop_window(context, &definition.id)?;
        let mut iteration = 0_u32;
        loop {
            check_cancelled(context)?;
            for step in &enabled_steps {
                check_cancelled(context)?;
                execute_step(
                    shared,
                    context,
                    definition,
                    role_id,
                    invocation_role_ids,
                    step,
                    iteration,
                    ancestry,
                    &mut held_keys,
                )?;
            }
            iteration = iteration.saturating_add(1);
            update_iteration(shared, context, &definition.id, role_id, iteration);
            if iteration == 1 {
                wait_for_first_iteration(context, role_id, invocation_role_ids.len())?;
            }
            if context
                .control
                .stop_after_first_iteration
                .load(Ordering::Acquire)
                || single_iteration
                || matches!(definition.repeat, MacroRepeat::Once)
            {
                break;
            }
            let MacroRepeat::Loop {
                interval_ms,
                max_iterations,
                max_duration_ms,
            } = definition.repeat
            else {
                break;
            };
            // A zero interval means "do not wait between iterations", which is
            // only meaningful when the iteration actually dispatches input --
            // every key and click already pays `post_input_delay_ms`. A macro
            // whose steps dispatch nothing would otherwise spin a whole core on
            // `yield_now` while contending for the shared status lock, so its
            // loop is floored instead.
            let interval_ms = if interval_ms == 0 && !dispatches_input {
                EMPTY_LOOP_MINIMUM_INTERVAL_MS
            } else {
                interval_ms
            };
            if max_iterations.is_some_and(|limit| iteration >= limit)
                || !admit_next_loop_round(
                    context,
                    &definition.id,
                    iteration,
                    interval_ms,
                    max_duration_ms,
                )?
            {
                break;
            }
            wait_cancelable_for_role(context, role_id, interval_ms)?;
        }
        if matches!(definition.repeat, MacroRepeat::Once)
            && !held_keys.is_empty()
            && !single_iteration
            && !context
                .control
                .stop_after_first_iteration
                .load(Ordering::Acquire)
        {
            wait_until_cancelled(context)?;
        }
        Ok(())
    })();
    release_held_keys(shared, context, &mut held_keys);
    execution
}

#[allow(clippy::too_many_arguments)]
fn execute_step(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    definition: &MacroDefinition,
    role_id: &str,
    invocation_role_ids: &[String],
    step: &MacroStepDefinition,
    iteration: u32,
    ancestry: &[String],
    held_keys: &mut Vec<HeldKey>,
) -> Result<(), String> {
    check_cancelled(context)?;
    match step {
        MacroStepDefinition::Key {
            id,
            code,
            modifiers,
            action,
            duration_ms,
            ..
        } => {
            let sequence = acquire_input_sequence(
                shared,
                role_id,
                &context.control,
                RoleInputSequenceAccess::Step,
            )?;
            let hold_until_stop = action.as_deref() == Some("hold_until_stop");
            let timed_hold_ms = if action.as_deref() == Some("hold_for_duration") {
                Some(duration_ms.ok_or_else(|| "timed macro key hold has no duration".to_owned())?)
            } else {
                None
            };
            let key = HeldKey {
                code: code.clone(),
                modifiers: modifiers.clone().unwrap_or_default(),
                owner_id: format!("{}:{role_id}:{}:{id}", context.control.id, definition.id),
                role_id: role_id.to_owned(),
            };
            let already_held =
                hold_until_stop && held_keys.iter().any(|held| held.owner_id == key.owner_id);
            if !already_held {
                if let Err(error) = perform_key_phase(shared, context, &key, "hold") {
                    let _ = perform_key_phase(shared, context, &key, "release");
                    return Err(error);
                }
                if hold_until_stop {
                    register_held_key(shared, &key);
                    held_keys.push(key);
                } else if let Some(hold_ms) = timed_hold_ms {
                    // Registered like any held key, so a context loss reasserts
                    // it and an ownership transfer sees it.
                    register_held_key(shared, &key);
                    let timing_result = sequence.during_timed_hold(hold_ms, || {
                        wait_cancelable_for_role(context, role_id, hold_ms)
                    });
                    let release_result = perform_key_phase(shared, context, &key, "release");
                    unregister_held_key(shared, &key.owner_id);
                    timing_result?;
                    release_result?;
                } else {
                    let timing_result =
                        wait_cancelable_for_role(context, role_id, context.settings.key_hold_ms);
                    let release_result = perform_key_phase(shared, context, &key, "release");
                    timing_result?;
                    release_result?;
                }
            }
            wait_cancelable_for_role(context, role_id, context.settings.post_input_delay_ms)
        }
        MacroStepDefinition::Click {
            id,
            button,
            anchor,
            position,
            ..
        } => {
            let _sequence = acquire_input_sequence(
                shared,
                role_id,
                &context.control,
                RoleInputSequenceAccess::Step,
            )?;
            let (unit, x, y) = position.unit_and_point();
            perform_action(
                shared,
                context,
                role_id,
                BrowserAction::Click {
                    anchor: anchor.clone(),
                    unit: unit.to_owned(),
                    x,
                    y,
                    button: button.as_deref().unwrap_or("left").to_owned(),
                },
                false,
            )?;
            mark_click(shared, context, &definition.id, role_id, id);
            wait_cancelable_for_role(context, role_id, context.settings.post_input_delay_ms)
        }
        MacroStepDefinition::Scroll {
            anchor,
            position,
            delta_x,
            delta_y,
            ..
        } => {
            let _sequence = acquire_input_sequence(
                shared,
                role_id,
                &context.control,
                RoleInputSequenceAccess::Step,
            )?;
            let (unit, x, y) = position.unit_and_point();
            perform_action(
                shared,
                context,
                role_id,
                BrowserAction::Wheel {
                    anchor: anchor.clone(),
                    unit: unit.to_owned(),
                    x,
                    y,
                    delta_x: *delta_x,
                    delta_y: *delta_y,
                },
                false,
            )?;
            wait_cancelable_for_role(context, role_id, context.settings.post_input_delay_ms)
        }
        MacroStepDefinition::Drag {
            button,
            anchor,
            position,
            to_x,
            to_y,
            duration_ms,
            ..
        } => {
            let sequence = acquire_input_sequence(
                shared,
                role_id,
                &context.control,
                RoleInputSequenceAccess::Step,
            )?;
            // Another Macro may release its keys meanwhile. A drag is shorter
            // than the stop bound, so a transfer still waits for its button.
            sequence.during_timed_hold(*duration_ms, || {
                execute_drag(
                    shared,
                    context,
                    role_id,
                    anchor.as_deref(),
                    button.as_deref().unwrap_or("left"),
                    position,
                    (*to_x, *to_y),
                    *duration_ms,
                )
            })?;
            wait_cancelable_for_role(context, role_id, context.settings.post_input_delay_ms)
        }
        MacroStepDefinition::Delay { ms, .. } => wait_cancelable_for_role(context, role_id, *ms),
        MacroStepDefinition::Macro {
            macro_id,
            call_mode,
            ..
        } if call_mode.as_deref() == Some("trigger") => {
            spawn_triggered_macro(shared, context, macro_id.clone(), ancestry.to_owned());
            Ok(())
        }
        MacroStepDefinition::Macro { id, macro_id, .. } => run_synchronous_child_at_barrier(
            shared,
            context,
            macro_id,
            ancestry.to_owned(),
            &format!("{}:{iteration}:{id}", definition.id),
            role_id,
            invocation_role_ids,
        ),
    }
}

/// Presses at the start point, moves in even steps, and always releases the
/// button it pressed, including after cancellation or a failed move.
#[allow(clippy::too_many_arguments)]
fn execute_drag(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    role_id: &str,
    anchor: Option<&str>,
    button: &str,
    position: &crate::model::MacroClickDefinition,
    end: (f64, f64),
    duration_ms: u32,
) -> Result<(), String> {
    let (unit, start_x, start_y) = position.unit_and_point();
    let edge = |phase: &str, x: f64, y: f64| BrowserAction::Pointer {
        phase: phase.to_owned(),
        anchor: anchor.map(str::to_owned),
        unit: unit.to_owned(),
        x,
        y,
        button: button.to_owned(),
    };
    let moves = (duration_ms / DRAG_MOVE_INTERVAL_MS).clamp(2, DRAG_MOVE_LIMIT);
    let mut point = (start_x, start_y);
    let gesture = (|| {
        perform_action(shared, context, role_id, edge("down", start_x, start_y), false)?;
        for index in 1..=moves {
            wait_cancelable_for_role(context, role_id, duration_ms / moves)?;
            let progress = f64::from(index) / f64::from(moves);
            point = (
                start_x + (end.0 - start_x) * progress,
                start_y + (end.1 - start_y) * progress,
            );
            perform_action(shared, context, role_id, edge("move", point.0, point.1), false)?;
        }
        Ok(())
    })();
    let release = perform_action(shared, context, role_id, edge("up", point.0, point.1), true);
    gesture.and(release)
}

fn begin_loop_window(context: &ExecutionContext, macro_id: &str) -> Result<(), String> {
    context
        .control
        .loop_windows
        .lock()
        .map_err(|_| "macro loop window lock poisoned".to_owned())?
        .entry(macro_id.to_owned())
        .or_insert_with(|| LoopWindow {
            started_at: Instant::now(),
            admitted_rounds: 1,
            closed: false,
        });
    Ok(())
}

/// Every role of one invocation runs the same rounds: the first role to finish
/// a round decides whether another one starts, and the others follow, so a role
/// can never wait at a called-Macro barrier for one that already stopped.
fn admit_next_loop_round(
    context: &ExecutionContext,
    macro_id: &str,
    finished_rounds: u32,
    interval_ms: u32,
    max_duration_ms: Option<u32>,
) -> Result<bool, String> {
    let Some(max_duration_ms) = max_duration_ms else {
        return Ok(true);
    };
    let mut windows = context
        .control
        .loop_windows
        .lock()
        .map_err(|_| "macro loop window lock poisoned".to_owned())?;
    let Some(window) = windows.get_mut(macro_id) else {
        return Ok(true);
    };
    if finished_rounds < window.admitted_rounds {
        return Ok(true);
    }
    // The next round starts only after the interval, so that is what is limited.
    let next_round_at =
        window.started_at.elapsed() + Duration::from_millis(u64::from(interval_ms));
    if !window.closed && next_round_at < Duration::from_millis(u64::from(max_duration_ms))
    {
        window.admitted_rounds = finished_rounds.saturating_add(1);
        return Ok(true);
    }
    window.closed = true;
    Ok(false)
}

fn run_synchronous_child_at_barrier(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    macro_id: &str,
    ancestry: Vec<String>,
    barrier_key: &str,
    role_id: &str,
    invocation_role_ids: &[String],
) -> Result<(), String> {
    let barrier = {
        let mut barriers = context
            .control
            .barriers
            .lock()
            .map_err(|_| "macro barrier registry lock poisoned".to_owned())?;
        Arc::clone(barriers.entry(barrier_key.to_owned()).or_insert_with(|| {
            Arc::new(InvocationBarrier {
                ready: Condvar::new(),
                state: Mutex::new(InvocationBarrierState::default()),
            })
        }))
    };
    let should_start = {
        let mut state = barrier
            .state
            .lock()
            .map_err(|_| "macro barrier lock poisoned".to_owned())?;
        state.arrived_role_ids.insert(role_id.to_owned());
        let should_start =
            !state.started && state.arrived_role_ids.len() == invocation_role_ids.len();
        if should_start {
            state.started = true;
        }
        should_start
    };
    if should_start {
        let outcome = run_synchronous_child(shared, context, macro_id, ancestry);
        if let Ok(mut state) = barrier.state.lock() {
            state.outcome = Some(outcome.clone());
            barrier.ready.notify_all();
        }
    }
    let mut state = barrier
        .state
        .lock()
        .map_err(|_| "macro barrier lock poisoned".to_owned())?;
    let outcome = loop {
        if let Some(outcome) = &state.outcome {
            break outcome.clone();
        }
        if context.control.cancelled.load(Ordering::Acquire) {
            break Err("macro run cancelled".to_owned());
        }
        state = barrier
            .ready
            .wait(state)
            .map_err(|_| "macro barrier lock poisoned".to_owned())?;
    };
    state.departed_role_ids.insert(role_id.to_owned());
    let should_remove = state.departed_role_ids.len() >= invocation_role_ids.len();
    drop(state);
    if should_remove
        && let Ok(mut barriers) = context.control.barriers.lock()
        && barriers
            .get(barrier_key)
            .is_some_and(|candidate| Arc::ptr_eq(candidate, &barrier))
    {
        barriers.remove(barrier_key);
    }
    outcome
}

fn run_synchronous_child(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    macro_id: &str,
    ancestry: Vec<String>,
) -> Result<(), String> {
    let child = start_child_invocation(
        shared,
        context,
        macro_id,
        ancestry,
        true,
        &context.control,
        false,
    )?
    .ok_or_else(|| {
        let name = context
            .macros
            .get(macro_id)
            .map(|definition| definition.name.as_str())
            .unwrap_or(macro_id);
        format!("Called macro \"{name}\" is already running.")
    })?;
    loop {
        let wake = context
            .control
            .wake
            .0
            .lock()
            .map_err(|_| "macro wait lock poisoned".to_owned())?;
        if context.control.cancelled.load(Ordering::Acquire) {
            drop(wake);
            cancel_control(&child);
            let wait_result = wait_finished(&child);
            remove_owned_child(&context.control, &child.id);
            wait_result.map_err(|error| error.to_string())?;
            return Err("macro run cancelled".to_owned());
        }
        if child.execution_finished.load(Ordering::Acquire) {
            break;
        }
        drop(
            context
                .control
                .wake
                .1
                .wait(wake)
                .map_err(|_| "macro wait lock poisoned".to_owned())?,
        );
    }
    match child
        .outcome
        .lock()
        .map_err(|_| "child macro outcome lock poisoned".to_owned())?
        .clone()
        .unwrap_or_else(|| Err("child macro outcome is unavailable".to_owned()))
    {
        Ok(()) => Ok(()),
        Err(_error)
            if child.cancelled.load(Ordering::Acquire)
                && child
                    .failed_role_id
                    .lock()
                    .is_ok_and(|failed_role_id| failed_role_id.is_none()) =>
        {
            let message = "Cancelled because a called macro was stopped.".to_owned();
            if let Ok(mut cancellation_error) = context.control.cancellation_error.lock() {
                *cancellation_error = Some(message.clone());
            }
            Err(message)
        }
        Err(error) => Err(error),
    }
}

fn spawn_triggered_macro(
    shared: &Arc<Shared>,
    context: &ExecutionContext,
    macro_id: String,
    ancestry: Vec<String>,
) {
    if let Ok(mut children) = context.control.children.0.lock() {
        children.pending_starts = children.pending_starts.saturating_add(1);
    } else {
        return;
    }
    let shared = Arc::clone(shared);
    let context = context.clone();
    let pending_control = Arc::clone(&context.control);
    let spawn = thread::Builder::new()
        .name("rion-macro-trigger".to_owned())
        .spawn(move || {
            let started = start_child_invocation(
                &shared,
                &context,
                &macro_id,
                ancestry,
                false,
                &context.control,
                true,
            );
            finish_pending_child_start(&context.control);
            let Ok(Some(child)) = started else {
                return;
            };
            if context.control.cancelled.load(Ordering::Acquire)
                || (context.control.terminating.load(Ordering::Acquire)
                    && !context.control.finished_naturally.load(Ordering::Acquire))
            {
                cancel_control(&child);
            }
            let _ = wait_finished(&child);
        });
    finish_pending_child_start_after_spawn(&pending_control, &spawn);
}

fn finish_pending_child_start(control: &InvocationControl) {
    if let Ok(mut children) = control.children.0.lock() {
        children.pending_starts = children.pending_starts.saturating_sub(1);
        control.children.1.notify_all();
    }
}

fn finish_pending_child_start_after_spawn<T, E>(control: &InvocationControl, spawn: &Result<T, E>) {
    if spawn.is_err() {
        finish_pending_child_start(control);
    }
}
