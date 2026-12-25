pub(crate) struct ManagedShortcutPhaseDispatch<'a> {
    pub operation_id: &'a str,
    pub role_id: &'a str,
    pub surface_generation: u64,
    pub document_instance_id: &'a str,
    pub shortcut_cycle_id: &'a str,
    pub code: &'a str,
    pub phase: &'a str,
    pub modifier_codes: &'a [String],
}

impl MacroRuntime {
    pub fn dispatch_managed_shortcut_phase(
        &self,
        dispatch: ManagedShortcutPhaseDispatch<'_>,
    ) -> CoreResult<Vec<String>> {
        let phase = match dispatch.phase {
            "keyDown" => "hold",
            "keyUp" => "release",
            _ => {
                return Err(CoreError::Domain {
                    code: "MANAGED_SHORTCUT_PHASE_INVALID",
                    message: "The managed shortcut phase is invalid.".to_owned(),
                });
            }
        };
        let control = new_invocation_control(
            format!("managed-shortcut:{}", dispatch.operation_id),
            format!("managed-shortcut:{}", dispatch.shortcut_cycle_id),
            HashSet::from([dispatch.role_id.to_owned()]),
        );
        let exact_surface = ExactBrowserActionSurface {
            role_id: dispatch.role_id.to_owned(),
            surface_generation: dispatch.surface_generation,
            document_instance_id: dispatch.document_instance_id.to_owned(),
        };
        perform_actions_with_control(
            &self.shared,
            &control,
            vec![(
                dispatch.role_id,
                managed_shortcut_key(
                    phase,
                    dispatch.shortcut_cycle_id,
                    dispatch.code,
                    dispatch.modifier_codes,
                ),
            )],
            dispatch.phase == "keyUp",
            Some(&exact_surface),
        )
        .map_err(|failure| CoreError::Effect {
            code: failure.cause_code,
            message: failure.message,
        })
    }

    pub fn retire_managed_shortcut_surface(
        &self,
        role_id: &str,
        surface_generation: u64,
        document_instance_id: &str,
        shortcuts: &[(String, String, Vec<String>)],
    ) -> CoreResult<Vec<String>> {
        if shortcuts.is_empty() {
            return Ok(Vec::new());
        }
        let control = new_invocation_control(
            format!("managed-shortcut-retire:{role_id}:{surface_generation}"),
            format!("managed-shortcut-retire:{document_instance_id}"),
            HashSet::from([role_id.to_owned()]),
        );
        let exact_surface = ExactBrowserActionSurface {
            role_id: role_id.to_owned(),
            surface_generation,
            document_instance_id: document_instance_id.to_owned(),
        };
        let actions = shortcuts
            .iter()
            .map(|(shortcut_cycle_id, code, modifier_codes)| {
                (
                    role_id,
                    managed_shortcut_key("release", shortcut_cycle_id, code, modifier_codes),
                )
            })
            .collect::<Vec<_>>();
        perform_actions_with_control(
            &self.shared,
            &control,
            actions,
            true,
            Some(&exact_surface),
        )
        .map_err(|failure| CoreError::Effect {
            code: failure.cause_code,
            message: failure.message,
        })
    }
}

fn managed_shortcut_key(
    phase: &str,
    shortcut_cycle_id: &str,
    code: &str,
    modifier_codes: &[String],
) -> BrowserAction {
    let modifiers = [
        ("Alt", "alt"),
        ("Control", "ctrl"),
        ("Meta", "meta"),
        ("Shift", "shift"),
    ]
    .into_iter()
    .filter(|(prefix, _)| modifier_codes.iter().any(|code| code.starts_with(prefix)))
    .map(|(_, modifier)| modifier.to_owned())
    .collect();
    BrowserAction::Key {
        phase: phase.to_owned(),
        key: code.to_owned(),
        code: Some(code.to_owned()),
        modifiers,
        exact_modifier_codes: Some(modifier_codes.to_vec()),
        modifier_ownership: "physical-pass-through".to_owned(),
        owner_id: format!("managed-shortcut:{shortcut_cycle_id}"),
    }
}
