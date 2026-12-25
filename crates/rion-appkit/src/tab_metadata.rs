use crate::RuntimeTabsControllerError;
use std::{
    ffi::{CStr, c_char, c_void},
    ptr::NonNull,
};

unsafe extern "C" {
    fn rion_runtime_tabs_update_metadata(
        controller: *mut c_void,
        metadata_json: *const c_char,
    ) -> bool;
}

/// Applies one projection's localized strip labels and every tab's audio state
/// without laying the strip out. Call it after ensuring the projected tabs and
/// before committing their order.
///
/// # Safety
/// The controller and JSON must be live on the AppKit main thread for the call.
pub unsafe fn runtime_tabs_update_metadata(
    controller: NonNull<c_void>,
    metadata_json: &CStr,
) -> Result<(), RuntimeTabsControllerError> {
    crate::require_main_thread()?;
    // SAFETY: inherited from this function's exact-controller contract.
    if unsafe { rion_runtime_tabs_update_metadata(controller.as_ptr(), metadata_json.as_ptr()) } {
        Ok(())
    } else {
        Err(RuntimeTabsControllerError::ReadbackMismatch)
    }
}
