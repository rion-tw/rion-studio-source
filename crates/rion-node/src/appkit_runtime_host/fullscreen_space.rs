use super::*;

#[napi]
impl NativeAppKitRuntimeHost {
    /// Read before the exact host closes: true when its Space leaves with it.
    #[napi(js_name = "occupiesActiveFullscreenSpace")]
    pub fn occupies_active_fullscreen_space(
        &self,
        expected: AppKitRuntimeHostIdentity,
    ) -> Result<bool> {
        self.with_live_controller(&expected, platform::occupies_active_fullscreen_space)
    }
}
