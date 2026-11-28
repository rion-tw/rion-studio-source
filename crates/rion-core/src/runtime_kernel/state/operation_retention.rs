fn insert_operation(
    state: &mut RuntimeKernelState,
    operation_id: String,
    operation: RuntimeOperationRecord,
) {
    if state
        .operations
        .insert(operation_id.clone(), operation)
        .is_none()
    {
        state.operation_record_order.push_back(operation_id);
    }
}

/// Evicts the oldest terminal operation records beyond
/// `RETAINED_OPERATION_RECORDS`. Records that are pending, or that a tombstone
/// (close/relaunch fence), logical surface, or tab activation still names, are
/// retained regardless of age.
fn prune_terminal_operations(state: &mut RuntimeKernelState) {
    let Some(mut excess) = state
        .operations
        .len()
        .checked_sub(RETAINED_OPERATION_RECORDS)
        .filter(|excess| *excess > 0)
    else {
        return;
    };
    let referenced = state
        .tombstones
        .values()
        .map(|tombstone| tombstone.operation_id.as_str())
        .chain(
            state
                .logical_surfaces
                .values()
                .map(|surface| surface.operation_id.as_str()),
        )
        .chain(
            state
                .tab_activations
                .values()
                .filter_map(|activation| activation.native_operation_id.as_ref())
                .map(OperationId::as_str),
        )
        .collect::<HashSet<_>>();
    let operations = &mut state.operations;
    state.operation_record_order.retain(|operation_id| {
        if excess == 0 {
            return true;
        }
        let evictable = operations
            .get(operation_id)
            .is_some_and(|operation| operation.phase.is_terminal())
            && !referenced.contains(operation_id.as_str());
        if evictable {
            operations.remove(operation_id);
            excess -= 1;
        }
        !evictable
    });
}
