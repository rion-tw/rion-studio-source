impl AppCore {
    /// Only roles whose page differs from the shared settings are listed.
    fn role_page_projections(&self) -> CoreResult<Vec<crate::model::RolePageProjectionRecord>> {
        let roles = self.read_state_collection("roles")?;
        Ok(roles
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|role| {
                let settings = role.get("pageSettings")?;
                let settings: crate::model::RolePageSettingsRecord =
                    serde_json::from_value(settings.clone()).ok()?;
                (settings.effects.is_some() || settings.full_frame_rate).then_some(())?;
                Some(crate::model::RolePageProjectionRecord {
                    role_id: role.get("id")?.as_str()?.to_owned(),
                    effects: settings.effects,
                    full_frame_rate: settings.full_frame_rate,
                })
            })
            .collect())
    }

    /// A role removed while its page is still closing keeps the shared fonts.
    fn role_font_settings(
        &self,
        role_id: Option<&str>,
        shared: crate::model::BrowserFontSettingsRecord,
    ) -> CoreResult<crate::model::BrowserFontSettingsRecord> {
        let Some(role_id) = role_id else {
            return Ok(shared);
        };
        let role = self.with_runtime(|runtime| {
            runtime.state.read_record("roles".to_owned(), role_id.to_owned())
        })?;
        let original_fonts = role
            .and_then(|role| role.pointer("/pageSettings/originalFonts")?.as_bool())
            .unwrap_or(false);
        Ok(if original_fonts {
            crate::model::BrowserFontSettingsRecord {
                mode: "default".to_owned(),
                preset_id: None,
                slots: std::collections::HashMap::new(),
                ..shared
            }
        } else {
            shared
        })
    }
}
