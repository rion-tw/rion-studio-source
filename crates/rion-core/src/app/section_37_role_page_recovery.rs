impl AppCore {
    /// Projects Chromium's own unresponsive/responsive transition for the exact
    /// Role owner. A later owner of the same Role never inherits it.
    fn report_role_page_health(
        &self,
        role_id: &str,
        unresponsive: bool,
        expected_tab_id: &str,
        expected_owner_generation: u64,
    ) -> CoreResult<Vec<crate::model::BrowserRoleStatusRecord>> {
        {
            let _lane = self.embedded_runtime_sequence.acquire()?;
            let owner_is_current = self
                .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)?
                .snapshot
                .roles
                .iter()
                .any(|role| {
                    role.role_id == role_id
                        && role.runtime == "embedded"
                        && role.owner.tab_id == expected_tab_id
                        && role.owner.generation == expected_owner_generation
                });
            if !owner_is_current {
                return Err(CoreError::Domain {
                    code: "RUNTIME_ROLE_OWNER_STALE",
                    message: "The reporting page no longer owns this runtime role.".to_owned(),
                });
            }
            let mut pages = self.unresponsive_role_pages.write().map_err(|_| {
                CoreError::Internal("role page health lock poisoned".to_owned())
            })?;
            if unresponsive {
                pages.insert(role_id.to_owned(), expected_owner_generation);
            } else {
                pages.remove(role_id);
            }
        }
        let statuses = self.browser_statuses()?;
        self.emit(vec![CoreEvent::BrowserStatuses {
            statuses: statuses.clone(),
        }]);
        Ok(statuses
            .into_iter()
            .filter(|status| status.role_id == role_id)
            .collect())
    }

    fn apply_role_page_health(
        &self,
        statuses: &mut [crate::model::BrowserRoleStatusRecord],
    ) -> CoreResult<()> {
        let pages = self
            .unresponsive_role_pages
            .read()
            .map_err(|_| CoreError::Internal("role page health lock poisoned".to_owned()))?
            .clone();
        if pages.is_empty() {
            return Ok(());
        }
        let runtime_snapshot = self.browser_runtime.snapshot()?.browser_runtime;
        for status in statuses {
            let unresponsive = status.issue_reason.is_none()
                && pages.get(&status.role_id).is_some_and(|generation| {
                    runtime_snapshot.roles.iter().any(|role| {
                        role.role_id == status.role_id
                            && role.state == "running"
                            && role.owner.generation == *generation
                    })
                });
            if unresponsive {
                status.page_health = Some("unresponsive".to_owned());
            }
        }
        Ok(())
    }

    /// Replaces a crashed or hung page in place: the exact slot is released and
    /// claimed again, so the window, tab, and sibling Roles are left alone.
    fn restart_embedded_role(
        &self,
        role_id: &str,
    ) -> CoreResult<crate::model::BrowserRuntimeSnapshot> {
        let owner = self
            .invoke_browser_runtime(BrowserRuntimeCommand::Snapshot)?
            .snapshot
            .roles
            .iter()
            .find(|role| role.role_id == role_id && role.runtime == "embedded")
            .map(|role| role.owner.clone())
            .ok_or_else(|| CoreError::Domain {
                code: "EMBEDDED_ROLE_NOT_RUNNING",
                message: "The embedded role is not running.".to_owned(),
            })?;
        self.stop_embedded_role(role_id)?;
        self.claim_embedded_role_slot(&owner.tab_id, &owner.slot_id, None)
    }
}
