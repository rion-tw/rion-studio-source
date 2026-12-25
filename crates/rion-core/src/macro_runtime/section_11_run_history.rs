const MAX_RUN_HISTORY: usize = 200;

/// What a top-level invocation needs to describe itself once it ends.
struct RunHistorySeed {
    macro_id: String,
    macro_name: String,
    started_at: String,
    trial: bool,
}

impl MacroRuntime {
    /// Runs a definition that was not saved. It never leaves a restart intent,
    /// so input recovery ends a trial instead of repeating unsaved content.
    pub fn start_trial(&self, request: MacroStartRequest) -> CoreResult<Vec<MacroRunStatus>> {
        let run_lock = macro_run_lock(&self.shared, &request.macro_id)?;
        let _run = run_lock
            .lock()
            .map_err(|_| CoreError::Internal("macro run lock poisoned".to_owned()))?;
        let (statuses, control) = self.start_tracked(request, true)?;
        if let Ok(mut seed) = control.history_seed.lock()
            && let Some(seed) = seed.as_mut()
        {
            seed.trial = true;
        }
        mark_invocation_ready(&control);
        Ok(statuses)
    }

    /// Newest first.
    pub fn run_history(&self) -> CoreResult<Vec<crate::model::MacroRunRecord>> {
        Ok(self
            .shared
            .inner
            .lock()
            .map_err(|_| CoreError::Internal("macro runtime lock poisoned".to_owned()))?
            .run_history
            .iter()
            .rev()
            .cloned()
            .collect())
    }
}

/// Runs while the caller still owns the runtime lock. The statuses may already
/// be cleared, so the control carries the rounds and an external failure.
fn record_finished_run(
    inner: &mut Inner,
    control: &InvocationControl,
    completed: bool,
) -> Option<crate::model::MacroRunRecord> {
    let seed = control.history_seed.lock().ok()?.take()?;
    let prefix = format!("{}|", control.id);
    let statuses = inner
        .statuses
        .iter()
        .filter(|(key, status)| key.starts_with(&prefix) && status.macro_id == seed.macro_id)
        .map(|(_, status)| status)
        .collect::<Vec<_>>();
    let restarting = control.restarting_after_recovery.load(Ordering::Acquire);
    let (failed_role_id, error) =
        match statuses.iter().find(|status| status.state == "failed") {
            Some(failed) => (Some(failed.role_id.clone()), failed.error.clone()),
            None if statuses.is_empty() && !completed && !restarting => (
                control.failed_role_id.lock().ok()?.clone(),
                control.failure_message.lock().ok()?.clone(),
            ),
            None => (None, None),
        };
    let outcome = if failed_role_id.is_some() {
        "failed"
    } else if completed {
        "completed"
    } else if restarting {
        "restarted"
    } else {
        "stopped"
    };
    let mut role_ids = control.role_ids.iter().cloned().collect::<Vec<_>>();
    role_ids.sort_unstable();
    let run = crate::model::MacroRunRecord {
        id: control.id.clone(),
        macro_id: seed.macro_id.clone(),
        macro_name: seed.macro_name,
        role_ids,
        started_at: seed.started_at,
        ended_at: Utc::now().to_rfc3339(),
        iterations: control.finished_rounds.load(Ordering::Acquire),
        outcome: outcome.to_owned(),
        error,
        failed_role_id,
        trial: seed.trial,
    };
    if inner.run_history.len() >= MAX_RUN_HISTORY {
        inner.run_history.pop_front();
    }
    inner.run_history.push_back(run.clone());
    Some(run)
}
