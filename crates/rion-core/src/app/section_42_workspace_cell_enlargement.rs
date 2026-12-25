/// One cell of a live Workspace tab, found through the page it shows.
struct WorkspaceCell {
    window_id: String,
    tab_id: String,
    slot_id: String,
    enlarged_slot_id: Option<String>,
    role_ids: Vec<String>,
}

impl WorkspaceCell {
    fn is_enlarged(&self) -> bool {
        self.enlarged_slot_id.as_deref() == Some(self.slot_id.as_str())
    }
}

/// The page in a cell: a game role, or a website surface.
#[derive(Clone, Copy)]
enum WorkspaceCellContent<'a> {
    Role(&'a str),
    WebSurface(&'a str),
}

impl AppCore {
    /// Whether the cell of a role is enlarged; `None` outside a Workspace that
    /// has more than one cell.
    fn workspace_cell_enlarged(&self, role_id: &str) -> CoreResult<Option<bool>> {
        Ok(self
            .workspace_cell(WorkspaceCellContent::Role(role_id))?
            .map(|cell| cell.is_enlarged()))
    }

    /// Enlarges the cell, or gives every cell its saved size back when that
    /// cell already is the enlarged one. Nothing is saved.
    fn toggle_workspace_cell(&self, content: WorkspaceCellContent<'_>) -> CoreResult<()> {
        let _appearance_lease = self.workspace_appearance_sequence.acquire()?;
        let lane = self.embedded_runtime_sequence.acquire()?;
        let cell = self.workspace_cell(content)?.ok_or(CoreError::Domain {
            code: "WORKSPACE_CELL_UNAVAILABLE",
            message: "The page is no longer part of a Workspace with several cells.".to_owned(),
        })?;
        let next = (!cell.is_enlarged()).then(|| cell.slot_id.clone());
        self.set_enlarged_workspace_cell(&cell, next)?;
        let mut quarantine = None;
        let projected = self
            .supersede_active_workspace_divider_gestures()
            .and_then(|()| {
                self.project_workspace_appearance(Some(&cell.window_id), &mut quarantine)
            })
            .or_else(|error| {
                self.set_enlarged_workspace_cell(&cell, cell.enlarged_slot_id.clone())?;
                Err(error)
            });
        drop(lane);
        self.finish_workspace_appearance_quarantine(projected, quarantine)?;
        self.emit(vec![CoreEvent::OverlayChanged {
            role_ids: cell.role_ids,
        }]);
        Ok(())
    }

    fn set_enlarged_workspace_cell(
        &self,
        cell: &WorkspaceCell,
        slot_id: Option<String>,
    ) -> CoreResult<()> {
        let commit = self.apply_runtime_intent(crate::RuntimeIntent::SetTabEnlargedSlot {
            operation_id: uuid::Uuid::new_v4().to_string(),
            slot_id,
            tab_id: cell.tab_id.clone(),
            window_id: cell.window_id.clone(),
        })?;
        if commit.status == crate::RuntimeCommitStatus::Superseded {
            return Err(CoreError::Domain {
                code: "WORKSPACE_CELL_STALE",
                message: "The Workspace changed before its cell could be resized.".to_owned(),
            });
        }
        Ok(())
    }

    fn workspace_cell(
        &self,
        content: WorkspaceCellContent<'_>,
    ) -> CoreResult<Option<WorkspaceCell>> {
        let snapshot = self.browser_runtime.snapshot()?;
        // Another tab may still list the role; only its owner shows the page.
        let owner_tab_id = match content {
            WorkspaceCellContent::Role(role_id) => {
                let Some(owner) = snapshot
                    .browser_runtime
                    .roles
                    .iter()
                    .find(|owner| owner.role_id == role_id)
                else {
                    return Ok(None);
                };
                Some(owner.owner.tab_id.as_str())
            }
            WorkspaceCellContent::WebSurface(_) => None,
        };
        for window in snapshot.windows.values() {
            for tab in &window.tabs {
                if tab.workspace_slots.len() < 2
                    || owner_tab_id.is_some_and(|owner_tab_id| owner_tab_id != tab.id)
                {
                    continue;
                }
                let slot = tab
                    .workspace_slots
                    .iter()
                    .enumerate()
                    .find(|(index, slot)| match content {
                        WorkspaceCellContent::Role(role_id) => {
                            slot.role_id.as_deref() == Some(role_id)
                        }
                        WorkspaceCellContent::WebSurface(surface_id) => {
                            slot.web.is_some()
                                && workspace_web_surface_id(&tab.id, *index) == surface_id
                        }
                    });
                if let Some((_, slot)) = slot {
                    return Ok(Some(WorkspaceCell {
                        window_id: window.window_id.clone(),
                        tab_id: tab.id.clone(),
                        slot_id: slot.id.clone(),
                        enlarged_slot_id: tab.enlarged_slot_id.clone(),
                        role_ids: tab.role_ids.clone(),
                    }));
                }
            }
        }
        Ok(None)
    }
}

/// The cells as the window shows them: the saved layout, or that layout with
/// one enlarged cell. Every native projection reads this; saving never does.
fn displayed_workspace_slots(
    tab: &crate::RuntimeLiveTabRecord,
) -> std::borrow::Cow<'_, [crate::model::StateWorkspaceSlotRecord]> {
    let slots = tab.workspace_slots.as_slice();
    let rects = tab.enlarged_slot_id.as_ref().and_then(|slot_id| {
        let index = slots.iter().position(|slot| slot.id == *slot_id)?;
        let rects = slots
            .iter()
            .map(|slot| crate::model::LayoutRect {
                x: slot.rect.x,
                y: slot.rect.y,
                width: slot.rect.width,
                height: slot.rect.height,
            })
            .collect::<Vec<_>>();
        layout::enlarge_cell(&rects, index)
    });
    let Some(rects) = rects else {
        return std::borrow::Cow::Borrowed(slots);
    };
    slots
        .iter()
        .zip(rects)
        .map(|(slot, rect)| crate::model::StateWorkspaceSlotRecord {
            rect: crate::model::StateNormalizedRectRecord {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
            },
            ..slot.clone()
        })
        .collect::<Vec<_>>()
        .into()
}

fn displayed_workspace_tab(tab: &crate::RuntimeLiveTabRecord) -> crate::RuntimeLiveTabRecord {
    let workspace_slots = displayed_workspace_slots(tab).into_owned();
    crate::RuntimeLiveTabRecord {
        workspace_slots,
        ..tab.clone()
    }
}
