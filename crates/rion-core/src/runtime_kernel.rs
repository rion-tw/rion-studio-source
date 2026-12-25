//! Platform-neutral runtime topology, identity, and lifecycle authority.

mod state;
mod types;

pub use state::RuntimeKernel;
pub use types::{
    LaunchAttemptId, NativeRuntimeEvent, OperationId, RuntimeCommit, RuntimeCommitStatus,
    RuntimeDesiredEffect, RuntimeIntent, RuntimeLiveTabRecord, RuntimeLiveWindowRecord,
    RuntimeLogicalSurfaceRecord, RuntimeOperationPhase, RuntimeOperationRecord, RuntimeSnapshot,
    RuntimeSurfaceGeneration, RuntimeSurfaceLifecycle, RuntimeTabActivationRecord, RuntimeTabId,
    RuntimeTabTombstone, RuntimeTerminalEvent, RuntimeTopologyCommitInput,
    RuntimeWindowContextInitializeInput, RuntimeWindowGeneration,
    RuntimeWindowPlacementCommitInput, RuntimeWindowTopologyCommit,
};

#[cfg(test)]
mod tests;
