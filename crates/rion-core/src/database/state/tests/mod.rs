//! Focused behavior tests for the adjacent implementation.

include!("behavior_01_state_worker_requests_bound_queue_and_response_waits.rs");
include!("behavior_02_bulk_game_delete_classifies_once.rs");
include!("behavior_03_quick_access.rs");
include!("behavior_04_quick_access_shortcut_migration.rs");
include!("behavior_05_workspace_web_slot_migration.rs");
include!("behavior_06_role_session_migration.rs");
include!("behavior_07_role_session_migration_authority.rs");
include!("behavior_08_role_session_migration_reset_fences.rs");
include!("behavior_09_portable_snapshot_migration_authority.rs");
include!("behavior_10_macro_activation_mode_migration.rs");
include!("behavior_11_snapshot_replacement_preserves_extensions.rs");
include!("behavior_12_ordinals_after_delete.rs");
include!("behavior_13_deleted_sources_prune_saved_game_windows.rs");
include!("behavior_14_role_removal_clears_workspace_slot_zoom.rs");
include!("behavior_15_dangling_game_window_source_migration.rs");
include!("behavior_16_saved_workspace_tabs_follow_current_workspace.rs");
include!("behavior_17_mutations_rewrite_only_affected_rows.rs");
include!("behavior_18_snapshot_replacement_preserves_window_memory.rs");
include!("behavior_19_deletion_undo_conflicts.rs");
