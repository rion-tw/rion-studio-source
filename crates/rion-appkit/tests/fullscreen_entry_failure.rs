//! AppKit windows exist only on the main thread, which the default harness
//! never gives a test. This target has no harness, so its `main` owns it.

#[cfg(target_os = "macos")]
fn main() {
    use rion_appkit as _;

    unsafe extern "C" {
        fn rion_runtime_tabs_fullscreen_entry_failure_self_test() -> bool;
    }

    // SAFETY: the self-test owns its never-shown window and controller, and
    // returns only a value assertion across the C ABI.
    assert!(
        unsafe { rion_runtime_tabs_fullscreen_entry_failure_self_test() },
        "a refused fullscreen entry restores windowed chrome and reports itself"
    );
    println!("native fullscreen entry failure contract holds");
}

#[cfg(not(target_os = "macos"))]
fn main() {}
