/// Admits one complete key or click sequence at a time for a Role, in arrival
/// order. Waiters park on their own invocation's wake signal, so cancelling an
/// invocation also ends its wait instead of leaving it behind another Macro's
/// sequence.
#[derive(Default)]
struct RoleInputSequence {
    state: Mutex<RoleInputSequenceState>,
}

#[derive(Default)]
struct RoleInputSequenceState {
    occupied: bool,
    /// Set while the occupying step only waits for its timed key hold.
    timed_hold: Option<Duration>,
    waiters: VecDeque<Arc<RoleInputSequenceWaiter>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RoleInputSequenceAccess {
    /// A key or click step. Its wait ends when the invocation is cancelled.
    Step,
    /// Cleanup or reassertion of keys that are already held.
    HeldKeys,
    /// Moving the Role to another surface.
    OwnershipTransfer,
}

impl RoleInputSequenceAccess {
    /// A timed hold occupies its sequence for up to a day, so work on already
    /// held keys joins it. A transfer still waits for a hold that ends within
    /// the invocation stop bound, which keeps its Macro running.
    fn joins_timed_hold(self, hold: Option<Duration>) -> bool {
        hold.is_some_and(|hold| match self {
            Self::Step => false,
            Self::HeldKeys => true,
            Self::OwnershipTransfer => hold > INVOCATION_STOP_TIMEOUT,
        })
    }
}

struct RoleInputSequenceWaiter {
    access: RoleInputSequenceAccess,
    control: Arc<InvocationControl>,
    /// Whether the granted access occupies the sequence, once granted.
    occupies: std::sync::OnceLock<bool>,
}

struct RoleInputSequenceGuard {
    sequence: Arc<RoleInputSequence>,
    occupies: bool,
}

impl RoleInputSequence {
    fn acquire(
        self: &Arc<Self>,
        control: &Arc<InvocationControl>,
        access: RoleInputSequenceAccess,
    ) -> Result<RoleInputSequenceGuard, String> {
        let guard = |occupies| RoleInputSequenceGuard {
            sequence: Arc::clone(self),
            occupies,
        };
        let waiter = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| "macro input sequence lock poisoned".to_owned())?;
            if !state.occupied {
                state.occupied = true;
                return Ok(guard(true));
            }
            if access.joins_timed_hold(state.timed_hold) {
                return Ok(guard(false));
            }
            let waiter = Arc::new(RoleInputSequenceWaiter {
                access,
                control: Arc::clone(control),
                occupies: std::sync::OnceLock::new(),
            });
            // Held-key cleanup and transfers go ahead of steps that have not
            // started, but never into the middle of a running sequence.
            let position = if access == RoleInputSequenceAccess::Step {
                state.waiters.len()
            } else {
                state
                    .waiters
                    .iter()
                    .position(|waiter| waiter.access == RoleInputSequenceAccess::Step)
                    .unwrap_or(state.waiters.len())
            };
            state.waiters.insert(position, Arc::clone(&waiter));
            waiter
        };
        let mut wake = control
            .wake
            .0
            .lock()
            .map_err(|_| "macro wait lock poisoned".to_owned())?;
        loop {
            if let Some(occupies) = waiter.occupies.get() {
                return Ok(guard(*occupies));
            }
            if access == RoleInputSequenceAccess::Step && control.cancelled.load(Ordering::Acquire)
            {
                break;
            }
            wake = control
                .wake
                .1
                .wait(wake)
                .map_err(|_| "macro wait lock poisoned".to_owned())?;
        }
        drop(wake);
        if let Ok(mut state) = self.state.lock() {
            state
                .waiters
                .retain(|candidate| !Arc::ptr_eq(candidate, &waiter));
        }
        // A grant that raced the cancellation passes on to the next waiter.
        drop(waiter.occupies.get().map(|occupies| guard(*occupies)));
        Err("macro run cancelled".to_owned())
    }

    fn update(&self, update: impl FnOnce(&mut RoleInputSequenceState)) {
        let granted = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            update(&mut state);
            let mut granted = Vec::new();
            if !state.occupied
                && let Some(next) = state.waiters.pop_front()
            {
                state.occupied = true;
                let _ = next.occupies.set(true);
                granted.push(next);
            }
            let hold = state.timed_hold;
            state.waiters.retain(|waiter| {
                let joins = waiter.access.joins_timed_hold(hold);
                if joins {
                    let _ = waiter.occupies.set(false);
                    granted.push(Arc::clone(waiter));
                }
                !joins
            });
            granted
        };
        for waiter in granted {
            let _wake = waiter.control.wake.0.lock().ok();
            waiter.control.wake.1.notify_all();
        }
    }
}

impl RoleInputSequenceGuard {
    /// Runs the wait of a timed key hold while work on held keys may join.
    fn during_timed_hold<T>(&self, hold_ms: u32, wait: impl FnOnce() -> T) -> T {
        let hold = Duration::from_millis(u64::from(hold_ms));
        self.sequence.update(|state| state.timed_hold = Some(hold));
        let result = wait();
        self.sequence.update(|state| state.timed_hold = None);
        result
    }
}

impl Drop for RoleInputSequenceGuard {
    fn drop(&mut self) {
        if self.occupies {
            self.sequence.update(|state| {
                state.occupied = false;
                state.timed_hold = None;
            });
        }
    }
}

fn acquire_input_sequence(
    shared: &Shared,
    role_id: &str,
    control: &Arc<InvocationControl>,
    access: RoleInputSequenceAccess,
) -> Result<RoleInputSequenceGuard, String> {
    keyed_lock(&shared.input_sequence_role_locks, role_id)
        .ok_or_else(|| "macro input sequence registry lock poisoned".to_owned())?
        .acquire(control, access)
}

/// Returns the live lock for `key`, dropping registry entries nobody holds.
fn keyed_lock<T: Default>(registry: &Mutex<HashMap<String, Weak<T>>>, key: &str) -> Option<Arc<T>> {
    let mut locks = registry.lock().ok()?;
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(key).and_then(Weak::upgrade) {
        return Some(lock);
    }
    let lock = Arc::new(T::default());
    locks.insert(key.to_owned(), Arc::downgrade(&lock));
    Some(lock)
}
