use super::*;

const MAX_TAB_STRIP_LABEL_BYTES: usize = 512;

/// Localized text shared by the whole native tab strip.
#[napi(object)]
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppKitRuntimeTabStripLabels {
    pub close_tab: String,
    pub open_launcher: String,
    pub playing_audio: String,
    pub scroll_left: String,
    pub scroll_right: String,
    pub status_activating: String,
    pub status_degraded: String,
    pub status_failed: String,
    pub tab_muted: String,
}

#[napi(object)]
pub struct AppKitRuntimeTabAudio {
    pub tab_id: String,
    pub audible: bool,
    pub audio_muted: bool,
}

#[napi]
impl NativeAppKitRuntimeHost {
    /// Shows changed labels or audio on the exact projected tabs. It takes the
    /// next projection revision but never orders or lays out the strip: a held
    /// drag previews an order that Core has not projected yet.
    #[napi(js_name = "applyTabMetadata")]
    pub fn apply_tab_metadata(
        &self,
        expected: AppKitRuntimeHostIdentity,
        projection_revision: String,
        tabs: Vec<AppKitRuntimeTabAudio>,
        labels: AppKitRuntimeTabStripLabels,
    ) -> Result<AppKitRuntimeTabProjectionReceipt> {
        self.with_controller_resource(&expected, |lease| {
            self.require_identity(&expected)?;
            let revision = validate_projection_revision(&projection_revision)?;
            let mut state = self.state.lock().map_err(|_| state_poisoned_error())?;
            let controller = lease.pointer()?;
            lease.context.ensure_healthy()?;
            self.require_exact_native_window()?;
            let fingerprints = state.with_tab_audio(revision, &tabs)?;
            update_tab_metadata(controller, &tab_metadata_json(&fingerprints, &labels)?)?;
            state.projection_revision = revision;
            state.projected_tab_fingerprints = fingerprints;
            state.projected_tab_labels = Some(labels);
            Ok(projection_receipt(
                revision,
                &state.projected_tab_ids,
                state.projected_active_tab_id.clone(),
            ))
        })
    }
}

impl NativeHostState {
    /// The verified projection with only its audio replaced, or an error when
    /// the revision or the tabs are not the ones that follow it.
    pub(super) fn with_tab_audio(
        &self,
        revision: u64,
        tabs: &[AppKitRuntimeTabAudio],
    ) -> Result<Vec<TabProjectionFingerprint>> {
        if self.projection_poisoned
            || revision <= self.projection_revision
            || !tabs
                .iter()
                .map(|tab| &tab.tab_id)
                .eq(&self.projected_tab_ids)
        {
            return Err(adapter_error(
                Status::InvalidArg,
                "The AppKit tab metadata does not follow the verified tab projection.",
            ));
        }
        Ok(self
            .projected_tab_fingerprints
            .iter()
            .zip(tabs)
            .map(|(tab, audio)| TabProjectionFingerprint {
                audible: audio.audible,
                audio_muted: audio.audio_muted,
                ..tab.clone()
            })
            .collect())
    }

    /// A replayed revision must name the exact verified projection. Labels and
    /// audio are part of it: they can change while the tabs do not.
    pub(super) fn projects(
        &self,
        tabs: &[TabProjectionFingerprint],
        labels: &AppKitRuntimeTabStripLabels,
        active_tab_id: Option<&str>,
    ) -> bool {
        self.projected_tab_fingerprints == tabs
            && self.projected_tab_labels.as_ref() == Some(labels)
            && self.projected_active_tab_id.as_deref() == active_tab_id
    }
}

pub(super) fn tab_metadata_json(
    tabs: &[TabProjectionFingerprint],
    labels: &AppKitRuntimeTabStripLabels,
) -> Result<CString> {
    let malformed = [
        &labels.close_tab,
        &labels.open_launcher,
        &labels.playing_audio,
        &labels.scroll_left,
        &labels.scroll_right,
        &labels.status_activating,
        &labels.status_degraded,
        &labels.status_failed,
        &labels.tab_muted,
    ]
    .into_iter()
    .any(|label| {
        label.is_empty()
            || label.len() > MAX_TAB_STRIP_LABEL_BYTES
            || label.chars().any(char::is_control)
    });
    if malformed {
        return Err(adapter_error(
            Status::InvalidArg,
            "The AppKit tab strip labels are empty, oversized, or malformed.",
        ));
    }
    let audio = tabs
        .iter()
        .map(|tab| {
            (
                tab.tab_id.as_str(),
                serde_json::json!({
                    "audible": tab.audible,
                    "audioMuted": tab.audio_muted,
                }),
            )
        })
        .collect::<std::collections::BTreeMap<_, _>>();
    CString::new(serde_json::json!({ "labels": labels, "tabs": audio }).to_string())
        .map_err(|_| malformed_projection_error())
}
