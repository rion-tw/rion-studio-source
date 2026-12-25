use std::{
    collections::{BTreeMap, VecDeque},
    path::{Path, PathBuf},
    sync::LazyLock,
};

use chrono::Utc;
use regex::Regex;
use serde_json::Value;
use url::Url;
use uuid::Uuid;

use crate::model::{LogCaptureRecord, LogEntry, LogErrorDetails, LogLevel};

const CAPTURE_QUEUE_CAPACITY: usize = 256;
const MAX_DEPTH: usize = 5;
const MAX_KEYS: usize = 40;
const MAX_STRING_CHARS: usize = 4_000;

static SENSITIVE_KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(authorization|cookie|password|passwd|secret|session|token|api[-_]?key)")
        .expect("sensitive log key regex is valid")
});
static SENSITIVE_QUERY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)([?&](?:token|access_token|auth|key|secret|session)=)[^&#\s]*")
        .expect("sensitive log query regex is valid")
});

pub struct LogCaptureRuntime {
    current_level: LogLevel,
    metadata: LogSessionMetadata,
    pending: VecDeque<LogCaptureRecord>,
    sequence: u64,
    session_id: String,
    user_data_dir: PathBuf,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct LogSessionMetadata {
    pub(crate) application_version: Option<String>,
    pub(crate) build_commit: Option<String>,
    pub(crate) packaged: Option<bool>,
    pub(crate) runtime_contract_version: Option<u32>,
}

impl LogCaptureRuntime {
    #[cfg(test)]
    pub fn new(user_data_dir: PathBuf, current_level: LogLevel) -> Self {
        Self::new_with_metadata(user_data_dir, current_level, LogSessionMetadata::default())
    }

    pub(crate) fn new_with_metadata(
        user_data_dir: PathBuf,
        current_level: LogLevel,
        metadata: LogSessionMetadata,
    ) -> Self {
        Self {
            current_level,
            metadata,
            pending: VecDeque::with_capacity(CAPTURE_QUEUE_CAPACITY),
            sequence: 0,
            session_id: Uuid::new_v4().to_string(),
            user_data_dir,
        }
    }

    pub fn current_level(&self) -> LogLevel {
        self.current_level
    }

    pub fn set_level(&mut self, level: LogLevel) {
        self.current_level = level;
    }

    pub fn capture(&mut self, captures: Vec<LogCaptureRecord>) -> Vec<LogEntry> {
        self.capture_with_filter(captures, true)
    }

    pub(crate) fn capture_unfiltered(&mut self, captures: Vec<LogCaptureRecord>) -> Vec<LogEntry> {
        self.capture_with_filter(captures, false)
    }

    fn capture_with_filter(
        &mut self,
        captures: Vec<LogCaptureRecord>,
        apply_level_filter: bool,
    ) -> Vec<LogEntry> {
        for capture in captures {
            if self.pending.len() >= CAPTURE_QUEUE_CAPACITY {
                let discard_index = self
                    .pending
                    .iter()
                    .position(|candidate| {
                        matches!(candidate.level, LogLevel::Debug | LogLevel::Info)
                    })
                    .unwrap_or(0);
                self.pending.remove(discard_index);
            }
            self.pending.push_back(capture);
        }

        let mut entries = Vec::with_capacity(self.pending.len());
        while let Some(capture) = self.pending.pop_front() {
            if apply_level_filter && level_value(capture.level) < level_value(self.current_level) {
                continue;
            }
            self.sequence = self.sequence.saturating_add(1);
            let context = capture
                .context_raw_json
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                .and_then(
                    |value| match sanitize_value(value, &self.user_data_dir, 0) {
                        Value::Object(values) => {
                            Some(values.into_iter().collect::<BTreeMap<_, _>>())
                        }
                        _ => None,
                    },
                );
            entries.push(LogEntry {
                id: format!("{}:{}", self.session_id, self.sequence),
                timestamp: Utc::now().to_rfc3339(),
                level: capture.level,
                source: capture.source,
                // Storage rejects an empty event or message for the whole batch;
                // `Promise.reject(new Error())` must not discard its neighbours.
                event: non_empty(
                    sanitize_text(&capture.event, &self.user_data_dir)
                        .chars()
                        .take(120)
                        .collect(),
                ),
                message: non_empty(sanitize_text(&capture.message, &self.user_data_dir)),
                session_id: self.session_id.clone(),
                build_commit: self.metadata.build_commit.clone(),
                application_version: self.metadata.application_version.clone(),
                runtime_contract_version: self.metadata.runtime_contract_version,
                packaged: self.metadata.packaged,
                context,
                error: capture
                    .error
                    .map(|error| sanitize_error(error, &self.user_data_dir, 0)),
            });
        }
        entries
    }
}

fn level_value(level: LogLevel) -> u8 {
    match level {
        LogLevel::Debug => 10,
        LogLevel::Info => 20,
        LogLevel::Warn => 30,
        LogLevel::Error => 40,
    }
}

fn sanitize_error(error: LogErrorDetails, user_data_dir: &Path, depth: usize) -> LogErrorDetails {
    LogErrorDetails {
        name: sanitize_text(&error.name, user_data_dir),
        message: sanitize_text(&error.message, user_data_dir),
        stack: error
            .stack
            .map(|stack| sanitize_text(&stack, user_data_dir)),
        cause: (depth < MAX_DEPTH)
            .then(|| {
                error
                    .cause
                    .map(|cause| Box::new(sanitize_error(*cause, user_data_dir, depth + 1)))
            })
            .flatten(),
    }
}

fn sanitize_value(value: Value, user_data_dir: &Path, depth: usize) -> Value {
    sanitize_value_with_array_limit(value, user_data_dir, depth, MAX_KEYS)
}

fn sanitize_compatible_modifier_evidence(value: &Value, user_data_dir: &Path) -> Option<Value> {
    // Admit only the generated, closed diagnostic shape. Generic log contexts
    // retain their existing depth/key bounds and all text still gets redacted.
    let mut evidence: crate::model::CompatibleModifierEvidenceRecord =
        serde_json::from_value(value.clone()).ok()?;
    let excess = evidence.transitions.len().saturating_sub(64);
    evidence.transitions.drain(..excess);
    evidence.dropped_transition_count = evidence
        .dropped_transition_count
        .saturating_add(excess as u64);
    Some(sanitize_value_with_array_limit(
        serde_json::to_value(evidence).ok()?,
        user_data_dir,
        0,
        64,
    ))
}

fn sanitize_value_with_array_limit(
    value: Value,
    user_data_dir: &Path,
    depth: usize,
    array_limit: usize,
) -> Value {
    if depth >= MAX_DEPTH {
        return Value::String("<MAX_DEPTH>".to_owned());
    }
    match value {
        Value::String(value) => Value::String(sanitize_text(&value, user_data_dir)),
        Value::Array(values) => Value::Array(
            values
                .into_iter()
                .take(array_limit)
                .map(|value| {
                    sanitize_value_with_array_limit(value, user_data_dir, depth + 1, array_limit)
                })
                .collect(),
        ),
        Value::Object(values) => Value::Object(
            values
                .into_iter()
                .take(MAX_KEYS)
                .map(|(key, value)| {
                    let value = if SENSITIVE_KEY.is_match(&key) {
                        Value::String("<REDACTED>".to_owned())
                    } else if depth == 0 && key == "compatibleModifierEvidence" {
                        sanitize_compatible_modifier_evidence(&value, user_data_dir)
                            .unwrap_or_else(|| sanitize_value(value, user_data_dir, depth + 1))
                    } else {
                        sanitize_value_with_array_limit(
                            value,
                            user_data_dir,
                            depth + 1,
                            array_limit,
                        )
                    };
                    (key, value)
                })
                .collect(),
        ),
        primitive => primitive,
    }
}

fn sanitize_text(value: &str, user_data_dir: &Path) -> String {
    let mut text = value
        .chars()
        .filter(|character| {
            !matches!(
                *character as u32,
                0x00..=0x08 | 0x0b | 0x0c | 0x0e..=0x1f
            )
        })
        .collect::<String>();
    for (path, replacement) in [
        (Some(user_data_dir.to_path_buf()), "<USER_DATA>"),
        (home_directory(), "<HOME>"),
        (Some(std::env::temp_dir()), "<TEMP>"),
    ] {
        if let Some(path) = path {
            text = redact_path(&text, &path, replacement);
        }
    }
    text = SENSITIVE_QUERY
        .replace_all(&text, "$1<REDACTED>")
        .into_owned();
    // `TypeError: …` also parses as a URL, whose "fragment" would start at the
    // first `#private` frame; without a host, prose is never a URL.
    if let Ok(mut url) = Url::parse(&text)
        && (url.has_host() || !text.contains(char::is_whitespace))
        && (url.username() != ""
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some())
    {
        let _ = url.set_username("");
        let _ = url.set_password(None);
        url.set_query(None);
        url.set_fragment(None);
        text = url.to_string();
    }
    let mut characters = text.chars();
    let truncated = characters
        .by_ref()
        .take(MAX_STRING_CHARS)
        .collect::<String>();
    if characters.next().is_some() {
        format!("{truncated}…")
    } else {
        truncated
    }
}

fn non_empty(value: String) -> String {
    if value.is_empty() {
        "<EMPTY>".to_owned()
    } else {
        value
    }
}

/// Replaces every form a local path takes in captured text: native,
/// forward-slash (`C:/Users/...`) and percent-encoded file URL paths
/// (`file:///C:/Users/%E5%BC%A0...`), which ES module and `loadFile`
/// stack frames use. A user name must never survive into an export.
fn redact_path(text: &str, path: &Path, replacement: &str) -> String {
    let Some(native) = path.to_str().filter(|native| !native.is_empty()) else {
        return text.to_owned();
    };
    let mut text = text.replace(native, replacement);
    let forward = native.replace('\\', "/");
    if forward != native {
        text = text.replace(&forward, replacement);
    }
    if let Ok(url) = Url::from_file_path(path) {
        let encoded = url.path().trim_end_matches('/');
        if !encoded.is_empty() && encoded != native && encoded != forward {
            // `/C:/Users/x` keeps the URL's own leading slash; `/Users/x` is the path itself.
            let replacement = if native.starts_with('/') {
                replacement.to_owned()
            } else {
                format!("/{replacement}")
            };
            text = text.replace(encoded, &replacement);
        }
    }
    text
}

fn home_directory() -> Option<PathBuf> {
    // A user-set HOME on Windows must not hide the real profile path.
    let (primary, fallback) = if cfg!(windows) {
        ("USERPROFILE", "HOME")
    } else {
        ("HOME", "USERPROFILE")
    };
    std::env::var_os(primary)
        .or_else(|| std::env::var_os(fallback))
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{CoreEvent, LogSource};

    fn capture(level: LogLevel, context_raw_json: Option<&str>) -> LogCaptureRecord {
        LogCaptureRecord {
            level,
            source: LogSource::Main,
            event: "event".to_owned(),
            message: "https://user:pass@example.com/play?token=abc#secret".to_owned(),
            context_raw_json: context_raw_json.map(str::to_owned),
            error: None,
        }
    }

    #[test]
    fn owns_session_sequence_filtering_and_redaction() {
        let mut runtime = LogCaptureRuntime::new(PathBuf::from("/users/test/Rion"), LogLevel::Info);
        let entries = runtime.capture(vec![
            capture(LogLevel::Debug, None),
            capture(
                LogLevel::Info,
                Some(
                    r#"{
                      "authorization":"secret",
                      "nested":{
                        "token":"abc",
                        "url":"https://user:pass@example.com/play?token=abc#secret"
                      },
                      "path":"/users/test/Rion/logs"
                    }"#,
                ),
            ),
        ]);
        {
            assert_eq!(entries.len(), 1);
            assert_eq!(entries[0].id.split(':').count(), 2);
            assert_eq!(entries[0].message, "https://example.com/play");
            assert_eq!(
                entries[0].context.as_ref().unwrap()["authorization"],
                "<REDACTED>"
            );
            assert_eq!(
                entries[0].context.as_ref().unwrap()["nested"]["token"],
                "<REDACTED>"
            );
            assert_eq!(
                entries[0].context.as_ref().unwrap()["nested"]["url"],
                "https://example.com/play"
            );
            assert_eq!(
                entries[0].context.as_ref().unwrap()["path"],
                "<USER_DATA>/logs"
            );
        };
    }

    #[test]
    fn preserves_receipt_failure_classification_with_existing_text_redaction() {
        let value = serde_json::json!({"compatibleReceiptValidation": {
            "reason": "identity", "field": "sequence", "expected": "555", "received": "554",
            "expectedEventCount": 1, "reportedStatus": "applied", "reportedEventCount": 1,
            "reportedModifierMask": 12
        }});
        let result = sanitize_value(value.clone(), Path::new("/private/data"), 0);
        assert_eq!(result, value);
        let redacted = sanitize_value(
            serde_json::json!({"compatibleReceiptValidation": {
                "received": "/private/data/game", "secret": "do not retain"
            }}),
            Path::new("/private/data"),
            0,
        );
        assert_eq!(
            redacted["compatibleReceiptValidation"]["secret"],
            "<REDACTED>"
        );
        assert!(
            !redacted["compatibleReceiptValidation"]["received"]
                .as_str()
                .unwrap()
                .contains("/private/data")
        );
    }

    #[test]
    fn preserves_bounded_compatible_modifier_evidence_without_relaxing_generic_redaction() {
        let transitions = (1..=65)
            .map(|sequence| {
                serde_json::json!({
                    "sequence": sequence, "source": "compatible", "code": "AltLeft",
                    "phase": "rawKeyDown", "disposition": "dispatch", "physicalCodes": ["AltLeft"],
                    "coreCodes": ["AltLeft"], "eventModifierMask": 1
                })
            })
            .collect::<Vec<_>>();
        let context = serde_json::json!({
            "password": "private",
            "generic": {"a": {"b": {"c": {"d": {"password": "private"}}}}},
            "compatibleModifierEvidence": {
                "coreCodesBefore": [], "coreCodesAfter": ["AltLeft"],
                "nativePhysicalCodes": ["AltLeft"], "physicalCodesBefore": ["AltLeft"],
                "physicalCodesAfter": ["AltLeft"], "eventModifierMask": 1,
                "disposition": "dispatch", "transitions": transitions,
                "droppedTransitionCount": 2, "password": "private"
            }
        });
        let result = sanitize_value(context, Path::new("/app/data"), 0);
        let evidence = &result["compatibleModifierEvidence"];
        assert_eq!(evidence["transitions"].as_array().unwrap().len(), 64);
        assert_eq!(evidence["transitions"][0]["sequence"], 2);
        assert_eq!(evidence["transitions"][0]["coreCodes"][0], "AltLeft");
        assert_eq!(evidence["transitions"][63]["physicalCodes"][0], "AltLeft");
        assert_eq!(evidence["droppedTransitionCount"], 3);
        assert!(evidence.get("password").is_none());
        assert_eq!(result["password"], "<REDACTED>");
        assert_eq!(result["generic"]["a"]["b"]["c"]["d"], "<MAX_DEPTH>");
    }

    #[test]
    fn stamps_every_entry_with_immutable_session_build_attribution() {
        let mut runtime = LogCaptureRuntime::new_with_metadata(
            PathBuf::from("/users/test/Rion"),
            LogLevel::Info,
            LogSessionMetadata {
                application_version: Some("8.4.2".to_owned()),
                build_commit: Some("0b6e42f0".to_owned()),
                packaged: Some(true),
                runtime_contract_version: Some(22),
            },
        );
        let entries = runtime.capture(vec![
            capture(LogLevel::Info, None),
            capture(LogLevel::Warn, None),
        ]);

        assert!(entries.iter().all(|entry| {
            entry.application_version.as_deref() == Some("8.4.2")
                && entry.build_commit.as_deref() == Some("0b6e42f0")
                && entry.packaged == Some(true)
                && entry.runtime_contract_version == Some(22)
        }));
    }

    #[test]
    fn omits_absent_optional_fields_from_captured_log_event_json() {
        let mut runtime = LogCaptureRuntime::new(PathBuf::from("/users/test/Rion"), LogLevel::Info);
        let entries = runtime.capture(vec![capture(LogLevel::Error, None)]);
        let event = serde_json::to_value(CoreEvent::LogEntriesCaptured { entries }).unwrap();
        let entry = &event["entries"][0];

        assert!(entry.get("context").is_none());
        assert!(entry.get("error").is_none());
    }

    #[test]
    fn sanitizes_capture_cycles_long_strings_error_causes_and_cookie_diagnostics() {
        {
            let cause = LogErrorDetails {
                name: "Error".to_owned(),
                message: "token failure in /app/data".to_owned(),
                stack: None,
                cause: None,
            };
            let mut runtime = LogCaptureRuntime::new(PathBuf::from("/app/data"), LogLevel::Info);
            let entries = runtime.capture(vec![LogCaptureRecord {
                level: LogLevel::Error,
                source: LogSource::Main,
                event: "cycle".to_owned(),
                message: "x".repeat(5_000),
                context_raw_json: Some(r#"{"self":"<CIRCULAR>"}"#.to_owned()),
                error: Some(LogErrorDetails {
                    name: "Error".to_owned(),
                    message: "outer".to_owned(),
                    stack: None,
                    cause: Some(Box::new(cause)),
                }),
            }]);
            assert_eq!(entries[0].message.chars().count(), 4_001);
            assert_eq!(entries[0].context.as_ref().unwrap()["self"], "<CIRCULAR>");
            assert_eq!(
                entries[0]
                    .error
                    .as_ref()
                    .unwrap()
                    .cause
                    .as_ref()
                    .unwrap()
                    .message,
                "token failure in <USER_DATA>"
            );
        };

        {
            let mut runtime = LogCaptureRuntime::new(PathBuf::from("/tmp/rion"), LogLevel::Info);
            let entries = runtime.capture(vec![capture(
                LogLevel::Info,
                Some(r#"{"sourceItemCount":4,"flushFailed":true,"sessionStorage":"opaque-token"}"#),
            )]);
            let context = entries[0].context.as_ref().unwrap();
            assert_eq!(context["sourceItemCount"], 4);
            assert_eq!(context["flushFailed"], true);
            assert_eq!(context["sessionStorage"], "<REDACTED>");
        };
    }

    #[test]
    fn bounds_the_capture_queue_and_preserves_higher_severity_entries() {
        let mut runtime = LogCaptureRuntime::new(PathBuf::from("/tmp/rion"), LogLevel::Info);
        let mut captures = (0..CAPTURE_QUEUE_CAPACITY)
            .map(|_| capture(LogLevel::Info, None))
            .collect::<Vec<_>>();
        captures.push(capture(LogLevel::Error, None));
        let entries = runtime.capture(captures);
        assert_eq!(entries.len(), CAPTURE_QUEUE_CAPACITY);
        assert!(matches!(entries.last().unwrap().level, LogLevel::Error));
    }

    #[test]
    fn an_empty_message_or_event_keeps_a_storable_entry() {
        let mut runtime = LogCaptureRuntime::new(PathBuf::from("/tmp/rion"), LogLevel::Info);
        let mut empty = capture(LogLevel::Error, None);
        empty.message = "\u{0001}".to_owned();
        empty.event = String::new();
        let entries = runtime.capture(vec![empty, capture(LogLevel::Error, None)]);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].message, "<EMPTY>");
        assert_eq!(entries[0].event, "<EMPTY>");
        assert_eq!(entries[1].message, "https://example.com/play");
    }

    #[cfg(windows)]
    #[test]
    fn redacts_forward_slash_and_file_url_forms_of_a_non_ascii_windows_profile() {
        let home = Path::new(r"C:\Users\张三");
        let stack = concat!(
            r"at C:\Users\张三\app.js:1 ",
            "at C:/Users/张三/app.js:2 ",
            "at file:///C:/Users/%E5%BC%A0%E4%B8%89/AppData/main.js:3"
        );
        let redacted = redact_path(stack, home, "<HOME>");
        assert!(
            !redacted.contains("张三") && !redacted.contains("%E5%BC%A0"),
            "{redacted}"
        );
        assert_eq!(
            redacted,
            r"at <HOME>\app.js:1 at <HOME>/app.js:2 at file:///<HOME>/AppData/main.js:3"
        );
    }

    #[cfg(unix)]
    #[test]
    fn redacts_percent_encoded_file_url_forms_of_a_unix_home() {
        let home = Path::new("/Users/张三");
        let redacted = redact_path(
            "at /Users/张三/a.js at file:///Users/%E5%BC%A0%E4%B8%89/b.js",
            home,
            "<HOME>",
        );
        assert_eq!(redacted, "at <HOME>/a.js at file://<HOME>/b.js");
    }

    #[test]
    fn an_error_message_that_merely_looks_like_a_url_is_kept_whole() {
        let data = Path::new("/private/data");
        let stack =
            "TypeError: Is it open?\n    at Host.#attach (app.js:1:2)\n    at run (b.js:3:4)";
        assert_eq!(sanitize_text(stack, data), stack);
        // A real URL still loses its credentials, query and fragment.
        assert_eq!(
            sanitize_text("https://user:pass@example.com/play?ticket=abc#x", data),
            "https://example.com/play"
        );
        assert_eq!(sanitize_text("game:login?ticket=abc", data), "game:login");
    }
}
