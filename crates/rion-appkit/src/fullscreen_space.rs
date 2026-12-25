use crate::RuntimeTabsControllerError;
use std::{ffi::c_void, ptr::NonNull};

unsafe extern "C" {
    fn rion_runtime_tabs_occupies_active_fullscreen_space(controller: *mut c_void) -> bool;
}

/// Reads whether closing the controller's window takes the active fullscreen
/// Space away. AppKit refuses other fullscreen entries until that Space is gone.
///
/// # Safety
/// The controller must be live on the AppKit main thread for the call.
pub unsafe fn runtime_tabs_occupies_active_fullscreen_space(
    controller: NonNull<c_void>,
) -> Result<bool, RuntimeTabsControllerError> {
    crate::require_main_thread()?;
    // SAFETY: inherited from this function's exact-controller contract.
    Ok(unsafe { rion_runtime_tabs_occupies_active_fullscreen_space(controller.as_ptr()) })
}
