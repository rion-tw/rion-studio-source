NS_ASSUME_NONNULL_BEGIN

// Closing this window takes its Space away. macOS 27 refuses every other
// fullscreen entry until that Space is gone.
- (BOOL)occupiesActiveFullscreenSpace {
  return !_destroyed && _window != nil &&
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0 &&
      _window.isOnActiveSpace;
}

// AppKit has already restored the windowed style mask and frame. Rebuild the
// windowed chrome that preparation replaced, then report the refusal before the
// settled placement so the submitted operation ends on its own event.
- (void)settleFailedFullscreenEntry {
  if (_destroyed || !_window) return;
  [self prepareForFullscreenTransition:NO];
  _placementZoomed = _window.isZoomed;
  [self scheduleLiquidGlassTitlebarRehost];
  if (_actionHandler && _windowID.length > 0) {
    _actionHandler(@{
      @"type" : @"windowFullscreenEntryFailed",
      @"sourceWindowId" : _windowID
    });
  }
  [self emitWindowPlacementObservation];
}

bool rion_runtime_tabs_occupies_active_fullscreen_space(
    void * _Nullable rawController) {
  if (!NSThread.isMainThread || !rawController) return false;
  return [(__bridge RionRuntimeTabsController *)rawController
      occupiesActiveFullscreenSpace];
}

// Needs the main thread: it drives a real controller on a window that is never
// ordered in, and posts the notification AppKit posts for a refused entry.
bool rion_runtime_tabs_fullscreen_entry_failure_self_test(void) {
  if (!NSThread.isMainThread) return false;
  @autoreleasepool {
    [NSApplication sharedApplication];
    NSWindow *window = [[NSWindow alloc]
        initWithContentRect:NSMakeRect(0, 0, 900, 600)
                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                            NSWindowStyleMaskResizable
                    backing:NSBackingStoreBuffered
                      defer:YES];
    window.releasedWhenClosed = NO;
    NSMutableArray<NSDictionary<NSString *, id> *> *actions = [NSMutableArray array];
    RionRuntimeTabsController *controller = [[RionRuntimeTabsController alloc]
              initWithWindow:window
            windowIdentifier:@"window-probe"
               actionHandler:^(NSDictionary<NSString *, id> *action) {
                 [actions addObject:action];
               }
        contentLayoutHandler:^(RionRuntimeContentLayout layout) { (void)layout; }];
    if (!controller) return false;
    const NSRect frame = window.frame;
    [controller prepareForFullscreenTransition:YES];
    const BOOL prepared = controller->_fullscreenTransitionActive;
    [actions removeAllObjects];
    [NSNotificationCenter.defaultCenter
        postNotificationName:RionWindowDidFailToEnterFullScreenNotification
                      object:window];
    BOOL valid = prepared && !controller->_fullscreenTransitionActive &&
        !controller->_fullscreenHostReady && NSEqualRects(window.frame, frame) &&
        ![controller occupiesActiveFullscreenSpace] && actions.count == 2 &&
        [actions[0] isEqualToDictionary:@{
          @"type" : @"windowFullscreenEntryFailed",
          @"sourceWindowId" : @"window-probe"
        }] &&
        [actions[1][@"type"] isEqualToString:@"windowPlacementChanged"] &&
        ![actions[1][@"placementDiagnostics"][@"fullScreen"] boolValue];
    [controller destroy];
    [window close];
    return valid;
  }
}

NS_ASSUME_NONNULL_END
