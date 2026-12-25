impl AppCore {
    /// Validates editor content exactly like a save, then runs one round of it.
    /// Nothing is written: the candidate only replaces the stored Macro inside
    /// this invocation's start snapshot.
    fn start_macro_trial(
        &self,
        request: crate::model::MacroTrialRequest,
    ) -> CoreResult<Vec<crate::model::MacroRunStatus>> {
        let (_, settings) = self.with_runtime(|runtime| runtime.state.macro_configuration())?;
        let stored = serde_json::from_value::<Vec<crate::model::StateMacroRecord>>(
            self.read_state_collection("macros")?,
        )
        .map_err(|error| CoreError::Internal(error.to_string()))?;
        let (macros, macro_id) = crate::domain::macro_trial_records(
            stored,
            request.macro_id.as_deref(),
            request.input,
        )?;
        self.macro_runtime.start_trial(crate::model::MacroStartRequest {
            macros: macros
                .into_iter()
                .map(crate::model::MacroDefinition::from)
                .collect(),
            settings,
            macro_id,
            source_role_id: request.source_role_id,
            active_role_ids: self.macro_active_role_ids()?,
        })
    }
}
