const DESKTOP_PREFERENCES_KEY: &str = "desktopPreferences";
const PLAY_TIME_KEY: &str = "playTime";
const BREAK_REMINDER_MINUTES: std::ops::RangeInclusive<u32> = 15..=480;
const MAX_WEB_SHORTCUTS: usize = 40;
const MAX_WEB_SHORTCUT_NAME_CHARS: usize = 60;
const SCREENSHOT_FOLDER: &str = "Rion Studio";
const MAX_SCREENSHOT_BYTES: usize = 64 * 1024 * 1024;
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

/// What deletions removed, kept only while the app runs.
#[derive(Default)]
struct DeletionUndoOffers {
    latest: Option<crate::database::DeletionUndoRecord>,
    /// The latest deletion could not be undone because every Game Window is used.
    latest_waits: bool,
    /// An earlier deletion that still waits for that room.
    waiting: Option<crate::database::DeletionUndoRecord>,
}

impl DeletionUndoOffers {
    /// Returns the deletion that can no longer be undone.
    fn remember(
        &mut self,
        undo: crate::database::DeletionUndoRecord,
    ) -> Option<crate::database::DeletionUndoRecord> {
        let previous = self.latest.replace(undo);
        if std::mem::take(&mut self.latest_waits) {
            std::mem::replace(&mut self.waiting, previous)
        } else {
            previous
        }
    }

    fn slot(
        &mut self,
        waiting_for_room: bool,
    ) -> &mut Option<crate::database::DeletionUndoRecord> {
        if waiting_for_room { &mut self.waiting } else { &mut self.latest }
    }
}

fn serialize_result<T: serde::Serialize>(result: CoreResult<T>) -> CoreResult<Value> {
    serde_json::to_value(result?).map_err(|error| CoreError::Internal(error.to_string()))
}

fn start_play_companion(
    state: &StateDatabaseWorker,
    subscribers: &Mutex<Vec<Sender<Vec<CoreEvent>>>>,
    event_sender: Sender<Vec<CoreEvent>>,
) -> CoreResult<crate::play_companion::PlayCompanion> {
    // Play statistics are disposable: an unreadable record starts over instead
    // of keeping the application from opening.
    let ledger = state
        .read_scalar(PLAY_TIME_KEY.to_owned())?
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    let break_reminder_minutes = state
        .read_scalar(DESKTOP_PREFERENCES_KEY.to_owned())?
        .and_then(|value| {
            serde_json::from_value::<crate::model::DesktopPreferencesRecord>(value).ok()
        })
        .and_then(|preferences| preferences.break_reminder_minutes);
    let (sender, receiver) = bounded(EVENT_QUEUE_CAPACITY);
    subscribers
        .lock()
        .map_err(|_| CoreError::Internal("subscriber lock poisoned".to_owned()))?
        .push(sender);
    let write = state.scalar_writer(PLAY_TIME_KEY);
    crate::play_companion::PlayCompanion::start(
        receiver,
        Arc::new(move |events| publish_events(&event_sender, events)),
        ledger,
        Arc::new(move |ledger| {
            let result = serde_json::to_value(ledger)
                .map_err(|error| CoreError::Internal(error.to_string()))
                .and_then(&write);
            if let Err(error) = result {
                eprintln!("Could not save play time: {error}");
            }
        }),
        break_reminder_minutes,
    )
}

/// Accepts the bounded accelerator grammar the settings recorder produces:
/// one or more modifiers, at least one of them not Shift, then one key.
fn valid_accelerator(value: &str) -> bool {
    let mut parts = value.split('+').collect::<Vec<_>>();
    let Some(key) = parts.pop() else { return false };
    let mut seen = std::collections::HashSet::new();
    let modifiers_are_valid = parts.iter().all(|part| {
        matches!(*part, "Command" | "Control" | "Alt" | "Shift" | "Super") && seen.insert(*part)
    });
    let function_key = key
        .strip_prefix('F')
        .and_then(|number| number.parse::<u8>().ok())
        .is_some_and(|number| (1..=24).contains(&number));
    let single_key = key.len() == 1
        && key.bytes().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit());
    modifiers_are_valid
        && parts.iter().any(|part| *part != "Shift")
        && (function_key || single_key || matches!(key, "Space" | "Up" | "Down" | "Left" | "Right"))
}

fn normalize_web_shortcuts(shortcuts: &mut [crate::model::WebShortcutRecord]) -> CoreResult<()> {
    let invalid = || CoreError::Domain {
        code: "WEB_SHORTCUT_INVALID",
        message: "A website needs a name and an address that starts with http or https.".to_owned(),
    };
    if shortcuts.len() > MAX_WEB_SHORTCUTS {
        return Err(CoreError::Domain {
            code: "WEB_SHORTCUT_LIMIT",
            message: format!("The start page holds up to {MAX_WEB_SHORTCUTS} added websites."),
        });
    }
    let mut seen = std::collections::HashSet::new();
    for shortcut in shortcuts {
        shortcut.name = shortcut.name.trim().to_owned();
        if shortcut.name.is_empty()
            || shortcut.name.chars().count() > MAX_WEB_SHORTCUT_NAME_CHARS
            || shortcut.name.chars().any(char::is_control)
        {
            return Err(invalid());
        }
        shortcut.url = crate::domain::normalize_workspace_web_last_url(&shortcut.url)
            .map_err(|_| invalid())?;
        if !seen.insert(shortcut.url.clone()) {
            return Err(CoreError::Domain {
                code: "WEB_SHORTCUT_DUPLICATE",
                message: "This website is already on the start page.".to_owned(),
            });
        }
    }
    Ok(())
}

fn screenshot_file_stem(role_name: &str) -> String {
    let cleaned = role_name
        .chars()
        .map(|character| {
            if character.is_control() || r#"/\:*?"<>|"#.contains(character) { '_' } else { character }
        })
        .take(60)
        .collect::<String>();
    let trimmed = cleaned.trim_matches(['.', ' ']);
    if trimmed.is_empty() { "Role".to_owned() } else { trimmed.to_owned() }
}

impl AppCore {
    fn desktop_preferences(&self) -> CoreResult<crate::model::DesktopPreferencesRecord> {
        Ok(self.read_optional_scalar_state(DESKTOP_PREFERENCES_KEY)?.unwrap_or_default())
    }

    fn replace_desktop_preferences(
        &self,
        mut preferences: crate::model::DesktopPreferencesRecord,
    ) -> CoreResult<crate::model::DesktopPreferencesRecord> {
        normalize_web_shortcuts(&mut preferences.web_shortcuts)?;
        if preferences
            .break_reminder_minutes
            .is_some_and(|minutes| !BREAK_REMINDER_MINUTES.contains(&minutes))
        {
            return Err(CoreError::InvalidInput("The break reminder is invalid.".to_owned()));
        }
        if preferences
            .window_toggle_shortcut
            .as_deref()
            .is_some_and(|shortcut| !valid_accelerator(shortcut))
        {
            return Err(CoreError::InvalidInput("The global shortcut is invalid.".to_owned()));
        }
        let _guard = self.state_mutation_guard()?;
        if self.desktop_preferences()? != preferences {
            self.replace_scalar_state_under_guard(DESKTOP_PREFERENCES_KEY, preferences.clone())?;
        }
        self.play_companion.set_break_reminder(preferences.break_reminder_minutes)?;
        Ok(preferences)
    }

    /// A newer deletion replaces the latest one, unless that one waits for room:
    /// the newer deletion may be what makes the room. The browser data of a
    /// replaced deletion is erased.
    fn remember_deletion(&self, result: &mut Value) {
        let undo = result
            .get_mut("deletionUndo")
            .map(Value::take)
            .and_then(|undo| {
                serde_json::from_value::<Option<crate::database::DeletionUndoRecord>>(undo).ok()
            })
            .flatten();
        let superseded = match (undo, self.deletion_undo.lock()) {
            (Some(undo), Ok(mut offers)) => offers.remember(undo),
            _ => None,
        };
        let role_data = superseded.map(|record| record.role_data().to_vec()).unwrap_or_default();
        if role_data.is_empty() {
            return;
        }
        let user_data_dir = self.user_data_dir.clone();
        let spawned = std::thread::Builder::new()
            .name("rion-role-data-erase".to_owned())
            .spawn(move || {
                for data in role_data {
                    erase_role_data(&user_data_dir, &data.role_id, &data.operation_id);
                }
            });
        if let Err(error) = spawned {
            eprintln!("deleted role data stays until the next start: {error}");
        }
    }

    fn undo_deletion(
        &self,
        waiting_for_room: bool,
    ) -> CoreResult<crate::model::DeletionUndoResultRecord> {
        let _guard = self.state_mutation_guard()?;
        let record = self
            .deletion_undo_offers()?
            .slot(waiting_for_room)
            .clone()
            .ok_or_else(|| CoreError::Domain {
                code: "DELETION_UNDO_UNAVAILABLE",
                message: "There is no deletion left to undo.".to_owned(),
            })?;
        let restored_role_ids = record.removed_role_ids();
        let restored_count = u32::try_from(record.removed_count()).unwrap_or(u32::MAX);
        let mut initializations = Vec::new();
        let is_retained = |role_id: &&String| {
            record.role_data().iter().any(|data| data.role_id == **role_id)
        };
        let prepared = restored_role_ids.iter().filter(|id| !is_retained(id)).try_for_each(|role_id| {
            if self.runtime_contract_version < CHROMIUM_RUNTIME_MIN_CONTRACT_VERSION {
                return crate::role_browser_data::ensure(&self.user_data_dir, role_id).map(|_| ());
            }
            let initialization =
                crate::v23_role_initialization::new_evidence(role_id.clone(), self.platform);
            crate::v23_role_initialization::prepare_empty_store(
                &self.user_data_dir,
                &initialization,
            )?;
            initializations.push(initialization);
            Ok(())
        });
        let result = prepared.and_then(|()| {
            self.mutate_state_under_guard(StateMutation::DeletionUndo {
                record: Box::new(record.clone()),
                initializations: initializations.clone(),
            })
        });
        if let Err(error) = result {
            for initialization in &initializations {
                crate::v23_role_initialization::rollback_empty_store(
                    &self.user_data_dir,
                    initialization,
                );
            }
            if error.code() == crate::database::DELETION_UNDO_WINDOW_LIMIT {
                let mut offers = self.deletion_undo_offers()?;
                offers.latest_waits |= !waiting_for_room;
            }
            return Err(error);
        }
        let mut offers = self.deletion_undo_offers()?;
        if !waiting_for_room {
            offers.latest_waits = false;
        }
        *offers.slot(waiting_for_room) = None;
        drop(offers);
        self.browser_operations.unblock_restored_roles(&restored_role_ids)?;
        Ok(crate::model::DeletionUndoResultRecord { restored_count })
    }

    fn deletion_undo_offers(&self) -> CoreResult<std::sync::MutexGuard<'_, DeletionUndoOffers>> {
        self.deletion_undo
            .lock()
            .map_err(|_| CoreError::Internal("deletion undo lock poisoned".to_owned()))
    }

    fn save_role_screenshot(
        &self,
        role_id: &str,
        directory: &str,
        png_base64: &str,
    ) -> CoreResult<crate::model::RoleScreenshotRecord> {
        use base64::Engine as _;
        let role = self.read_state_record("roles", "id", role_id, "ROLE_NOT_FOUND", "Role not found.")?;
        let pictures = std::path::Path::new(directory);
        if !pictures.is_absolute() || !pictures.is_dir() {
            return Err(CoreError::InvalidInput("The pictures folder is unavailable.".to_owned()));
        }
        let png = (png_base64.len() <= MAX_SCREENSHOT_BYTES / 3 * 4 + 4)
            .then(|| base64::engine::general_purpose::STANDARD.decode(png_base64).ok())
            .flatten()
            .filter(|png| png.starts_with(PNG_SIGNATURE))
            .ok_or_else(|| CoreError::InvalidInput("The screenshot is invalid.".to_owned()))?;
        let folder = pictures.join(SCREENSHOT_FOLDER);
        let failed = |error: std::io::Error| CoreError::Domain {
            code: "ROLE_SCREENSHOT_SAVE_FAILED",
            message: format!("The screenshot could not be saved: {error}"),
        };
        fs::create_dir_all(&folder).map_err(failed)?;
        let stem = format!(
            "{} {}",
            screenshot_file_stem(role.get("name").and_then(Value::as_str).unwrap_or_default()),
            chrono::Local::now().format("%Y-%m-%d %H.%M.%S")
        );
        // Two captures in one second must not replace each other.
        for attempt in 1..=100 {
            let file_name =
                if attempt == 1 { format!("{stem}.png") } else { format!("{stem} ({attempt}).png") };
            let path = folder.join(&file_name);
            let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => file,
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(failed(error)),
            };
            if let Err(error) = std::io::Write::write_all(&mut file, &png) {
                drop(file);
                let _ = fs::remove_file(&path);
                return Err(failed(error));
            }
            return Ok(crate::model::RoleScreenshotRecord {
                file_name,
                path: path.to_string_lossy().into_owned(),
            });
        }
        Err(failed(std::io::Error::from(ErrorKind::AlreadyExists)))
    }
}
