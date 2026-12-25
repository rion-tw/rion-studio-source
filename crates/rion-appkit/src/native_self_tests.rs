unsafe extern "C" {
    fn rion_runtime_tabs_action_scope_self_test() -> bool;
    fn rion_runtime_tabs_drag_hysteresis_self_test() -> bool;
    fn rion_runtime_tabs_fullscreen_toolbar_policy_self_test() -> bool;
    fn rion_runtime_tabs_overflow_layout_self_test() -> bool;
    fn rion_runtime_tabs_shortcut_self_test() -> bool;
    fn rion_runtime_tabs_modifier_focus_self_test() -> bool;
    fn rion_runtime_tabs_workspace_divider_self_test() -> bool;
}

#[test]
fn native_layout_drag_shortcut_and_modifier_contracts_hold() {
    // SAFETY: each native self-test owns its temporary AppKit values and
    // returns only a value assertion across the C ABI.
    unsafe {
        assert!(rion_runtime_tabs_action_scope_self_test(), "action scope");
        assert!(rion_runtime_tabs_drag_hysteresis_self_test(), "drag");
        assert!(
            rion_runtime_tabs_fullscreen_toolbar_policy_self_test(),
            "fullscreen"
        );
        assert!(rion_runtime_tabs_overflow_layout_self_test(), "overflow");
        assert!(rion_runtime_tabs_shortcut_self_test(), "shortcut");
        assert!(rion_runtime_tabs_modifier_focus_self_test(), "modifier");
        assert!(rion_runtime_tabs_workspace_divider_self_test(), "divider");
    }
}
