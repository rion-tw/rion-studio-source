NS_ASSUME_NONNULL_BEGIN

#if defined(RION_DESKTOP_E2E)
// Disposable diagnostic branch: one controller-local ring, no events or I/O.
- (void)recordResizeDiagnostic:(NSString *)reason event:(nullable NSEvent *)event {
  [self recordResizeDiagnostic:reason event:event details:nil];
}

- (BOOL)resizeDiagnosticOwnsWindow:(NSWindow *)window {
  return _resizeDiagnosticRecords && !_destroyed && _window == window;
}

- (void)recordResizeDiagnostic:(NSString *)reason
                         event:(nullable NSEvent *)event
                       details:(nullable NSDictionary *)details {
  if (!_resizeDiagnosticRecords || _destroyed || !_window ||
      !NSThread.isMainThread) return;
  @try {
    NSWindow *window = _window;
    NSRect frame = window.frame;
    NSView *content = window.contentView;
    const BOOL pointer = event && (event.type == NSEventTypeLeftMouseDown ||
        event.type == NSEventTypeLeftMouseDragged || event.type == NSEventTypeLeftMouseUp);
    NSPoint screen = event.window
        ? [event.window convertPointToScreen:event.locationInWindow]
        : NSEvent.mouseLocation;
    NSPoint windowPoint = [window convertPointFromScreen:screen];
    NSPoint contentPoint = [content convertPoint:windowPoint fromView:nil];
    NSView *hit = pointer ? [content hitTest:contentPoint] : nil;
    CGEventRef cgEvent = pointer ? event.CGEvent : nullptr;
    NSDictionary *record = @{
      @"sequence" : @(++_resizeDiagnosticSequence),
      @"capturedAtUnixSeconds" : @(NSDate.date.timeIntervalSince1970),
      @"reason" : reason,
      @"method" : details ?: @{},
      @"windowID" : _windowID ?: @"",
      @"controllerPointer" : [NSString stringWithFormat:@"%p", self],
      @"windowPointer" : [NSString stringWithFormat:@"%p", window],
      @"windowNumber" : @(window.windowNumber),
      @"windowIdentifier" : window.accessibilityIdentifier ?: @"",
      @"frame" : @{ @"x" : @(frame.origin.x), @"y" : @(frame.origin.y),
                     @"width" : @(frame.size.width), @"height" : @(frame.size.height) },
      @"contentBounds" : @{ @"x" : @(content.bounds.origin.x), @"y" : @(content.bounds.origin.y),
          @"width" : @(content.bounds.size.width), @"height" : @(content.bounds.size.height) },
      @"contentLayoutRect" : @{ @"x" : @(window.contentLayoutRect.origin.x),
          @"y" : @(window.contentLayoutRect.origin.y), @"width" : @(window.contentLayoutRect.size.width),
          @"height" : @(window.contentLayoutRect.size.height) },
      @"minimumSize" : @{ @"width" : @(window.minSize.width), @"height" : @(window.minSize.height) },
      @"contentMinimumSize" : @{ @"width" : @(window.contentMinSize.width), @"height" : @(window.contentMinSize.height) },
      @"maximumSize" : @{ @"width" : @(window.maxSize.width), @"height" : @(window.maxSize.height) },
      @"contentMaximumSize" : @{ @"width" : @(window.contentMaxSize.width), @"height" : @(window.contentMaxSize.height) },
      @"resizeIncrements" : @{ @"width" : @(window.resizeIncrements.width), @"height" : @(window.resizeIncrements.height) },
      @"contentResizeIncrements" : @{ @"width" : @(window.contentResizeIncrements.width), @"height" : @(window.contentResizeIncrements.height) },
      @"aspectRatio" : @{ @"width" : @(window.aspectRatio.width), @"height" : @(window.aspectRatio.height) },
      @"contentAspectRatio" : @{ @"width" : @(window.contentAspectRatio.width), @"height" : @(window.contentAspectRatio.height) },
      @"styleMask" : @(window.styleMask), @"inLiveResize" : @(window.inLiveResize),
      @"keyWindow" : @(window.isKeyWindow), @"mainWindow" : @(window.isMainWindow),
      @"visible" : @(window.isVisible), @"fullscreenTransitionActive" : @(_fullscreenTransitionActive),
      @"windowedGeometryMutationDepth" : @(_windowedGeometryMutationDepth),
      @"windowedGeometryFailed" : @(_windowedGeometryFailed),
      @"event" : @{ @"type" : @(event ? event.type : 0), @"timestamp" : @(event ? event.timestamp : 0),
          @"windowNumber" : @(event ? event.windowNumber : 0), @"windowMatches" : @(event.window == window),
          @"locationX" : @(event ? event.locationInWindow.x : 0), @"locationY" : @(event ? event.locationInWindow.y : 0),
          @"screenX" : @(screen.x), @"screenY" : @(screen.y),
          @"ownerWindowX" : @(windowPoint.x), @"ownerWindowY" : @(windowPoint.y),
          @"contentX" : @(contentPoint.x), @"contentY" : @(contentPoint.y),
          @"modifierFlags" : @(event ? event.modifierFlags : 0),
          @"pressedMouseButtons" : @(NSEvent.pressedMouseButtons),
          @"buttonNumber" : @(pointer ? event.buttonNumber : -1),
          @"deltaX" : @(pointer ? event.deltaX : 0), @"deltaY" : @(pointer ? event.deltaY : 0),
          @"sourceProcessId" : @(cgEvent ? CGEventGetIntegerValueField(cgEvent, kCGEventSourceUnixProcessID) : -1),
          @"sourceStateId" : @(cgEvent ? CGEventGetIntegerValueField(cgEvent, kCGEventSourceStateID) : -1),
          @"combinedLeftButtonDown" : @(CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft)),
          @"hidLeftButtonDown" : @(CGEventSourceButtonState(kCGEventSourceStateHIDSystemState, kCGMouseButtonLeft)),
          @"hitViewClass" : hit ? NSStringFromClass(hit.class) : @"",
          @"hitPhysicalTarget" : @(RionRuntimePhysicalInputTarget(hit) != nil) }
    };
    if ([reason isEqualToString:[NSWindowWillStartLiveResizeNotification stringByAppendingString:@":before"]] ||
        [reason isEqualToString:[NSWindowDidEndLiveResizeNotification stringByAppendingString:@":before"]]) {
      NSMutableDictionary *withViews = [record mutableCopy];
      withViews[@"existingViewConstraints"] = RionResizeExistingViewMetadata(content, _accessoryController.view);
      record = withViews;
    }
    if (![NSJSONSerialization isValidJSONObject:record]) {
      ++_resizeDiagnosticDropped;
      return;
    }
    [_resizeDiagnosticRecords addObject:record];
    if (_resizeDiagnosticRecords.count > 128) {
      [_resizeDiagnosticRecords removeObjectAtIndex:0];
      ++_resizeDiagnosticDropped;
    }
  } @catch (NSException *exception) {
    (void)exception;
    ++_resizeDiagnosticDropped;
  }
}

- (void)observeResizeDiagnosticPointer:(NSEvent *)event {
  if (!_resizeDiagnosticRecords || _destroyed || !_window || !event ||
      (event.type != NSEventTypeLeftMouseDown &&
       event.type != NSEventTypeLeftMouseDragged && event.type != NSEventTypeLeftMouseUp)) return;
  @try {
    const NSPoint screen = event.window
        ? [event.window convertPointToScreen:event.locationInWindow] : NSEvent.mouseLocation;
    if (event.window != _window &&
        !(_window.isKeyWindow && _window.isMainWindow && NSPointInRect(screen, _window.frame))) return;
    [self recordResizeDiagnostic:@"mouse" event:event];
  } @catch (NSException *exception) {
    (void)exception;
    ++_resizeDiagnosticDropped;
  }
}

- (NSDictionary *)resizeDiagnosticJournal {
  NSMutableArray *records = [_resizeDiagnosticRecords mutableCopy] ?: [NSMutableArray array];
  if (records.count) {
    // The final exported row carries the immutable setup proof even when the
    // bounded ring has dropped its installation row, without duplicating it
    // in every retained record.
    NSMutableDictionary *last = [records.lastObject mutableCopy];
    last[@"hookInstallation"] = _resizeDiagnosticHookStatus ?: @[];
    records[records.count - 1] = last;
  }
  return @{ @"journalVersion" : @1, @"capacity" : @128,
            @"dropped" : @(_resizeDiagnosticDropped), @"sequence" : @(_resizeDiagnosticSequence),
            @"records" : records };
}
#endif

- (BOOL)updateTitlebarButtonPositionsForFrameView:
    (nullable NSView *)frameView {
  if (!frameView) return NO;
  SEL selector = NSSelectorFromString(@"_updateButtonPositions");
  if (![frameView respondsToSelector:selector]) return NO;

  NSMethodSignature *signature =
      [frameView methodSignatureForSelector:selector];
  if (!signature || signature.numberOfArguments != 2 ||
      signature.methodReturnLength != 0 ||
      std::strcmp(signature.methodReturnType, @encode(void)) != 0) {
    return NO;
  }

  NSInvocation *invocation =
      [NSInvocation invocationWithMethodSignature:signature];
  invocation.target = frameView;
  invocation.selector = selector;
  [invocation invoke];
  return YES;
}

- (BOOL)synchronizeTitlebarGeometryForFrameView:
    (nullable NSView *)frameView {
  if (!frameView) return NO;
  // AppKit resets customTitlebarHeight while entering fullscreen, then caches
  // the standard window-button origins against its 32pt fallback. Keep that
  // internal metric aligned with the marker-backed 40pt getter before native
  // top-edge reveal runs. This is a settled transition layout pass, never a
  // hover or reveal callback.
  BOOL updatedHeight =
      [self setCustomTitlebarHeight:kRionTitlebarHeight onFrameView:frameView];
  BOOL updatedButtons =
      [self updateTitlebarButtonPositionsForFrameView:frameView];
  frameView.needsLayout = YES;
  [frameView layoutSubtreeIfNeeded];
  if (!updatedHeight || !updatedButtons) {
    RionLogFullscreenTitlebarGeometrySyncUnavailable();
  }
  return updatedHeight && updatedButtons;
}

- (void)synchronizeFullScreenTitlebarGeometry {
  if (_destroyed || !_window ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) == 0) {
    return;
  }
  [self ensureTitlebarHeightOverride];
  [self ensureFullScreenTitlebarWidgetInsetOverrides];
  [self synchronizeTitlebarGeometryForFrameView:_titlebarFrameView];
  for (NSView *frameView in _titlebarWidgetInsetFrameViews.allObjects) {
    if (frameView == _titlebarFrameView) continue;
    [self updateTitlebarButtonPositionsForFrameView:frameView];
    frameView.needsLayout = YES;
    [frameView layoutSubtreeIfNeeded];
  }
}

- (NSUInteger)renderedTabCount {
  return _tabItems.count;
}

- (NSArray<NSToolbarItemIdentifier> *)toolbarAllowedItemIdentifiers:
    (NSToolbar *)toolbar {
  (void)toolbar;
  return @[ RionRuntimeToolbarSpacerIdentifier ];
}

- (NSArray<NSToolbarItemIdentifier> *)toolbarDefaultItemIdentifiers:
    (NSToolbar *)toolbar {
  (void)toolbar;
  return @[ RionRuntimeToolbarSpacerIdentifier ];
}

- (nullable NSToolbarItem *)toolbar:(NSToolbar *)toolbar
     itemForItemIdentifier:(NSToolbarItemIdentifier)itemIdentifier
 willBeInsertedIntoToolbar:(BOOL)flag {
  (void)toolbar;
  (void)flag;
  if (![itemIdentifier isEqualToString:RionRuntimeToolbarSpacerIdentifier]) return nil;
  NSToolbarItem *item =
      [[NSToolbarItem alloc] initWithItemIdentifier:itemIdentifier];
  RionRuntimeDraggableView *spacer = [[RionRuntimeDraggableView alloc]
      initWithFrame:NSMakeRect(0, 0, 1.0, kRionTabHeight)];
  spacer.translatesAutoresizingMaskIntoConstraints = NO;
  [NSLayoutConstraint activateConstraints:@[
    [spacer.widthAnchor constraintEqualToConstant:1.0],
    [spacer.heightAnchor constraintEqualToConstant:kRionTabHeight]
  ]];
  item.view = spacer;
  item.visibilityPriority = NSToolbarItemVisibilityPriorityHigh;
  return item;
}

- (RionRuntimeWindowedGeometry)captureWindowedGeometry {
  RionRuntimeWindowedGeometry geometry = {};
  NSWindow *window = _window;
  NSView *contentView = window.contentView;
  if (_destroyed || !window || !contentView) return geometry;
  [contentView.superview layoutSubtreeIfNeeded];
  [contentView layoutSubtreeIfNeeded];
  const NSRect contentBounds = contentView.bounds;
  const NSRect layoutRect =
      [contentView convertRect:window.contentLayoutRect fromView:nil];
  const RionRuntimeContentLayout layout = RionRuntimeContentLayoutForRects(
      contentBounds, layoutRect, contentView.isFlipped);
  geometry.frame = window.frame;
  geometry.contentSize = NSMakeSize(
      NSWidth(contentBounds), NSHeight(contentBounds) - layout.heightInset);
  geometry.valid = layout.valid &&
      std::isfinite(NSMinX(geometry.frame)) &&
      std::isfinite(NSMinY(geometry.frame)) &&
      std::isfinite(NSWidth(geometry.frame)) &&
      std::isfinite(NSHeight(geometry.frame)) &&
      std::isfinite(NSMaxY(geometry.frame)) &&
      NSWidth(geometry.frame) > 0 && NSHeight(geometry.frame) > 0 &&
      std::isfinite(geometry.contentSize.width) &&
      std::isfinite(geometry.contentSize.height) &&
      geometry.contentSize.width > 0 && geometry.contentSize.height > 0 &&
      !_destroyed && _window == window;
  return geometry;
}

- (BOOL)restoreWindowedGeometry:(RionRuntimeWindowedGeometry)geometry
                allowNativeFit:(BOOL)allowNativeFit {
  NSWindow *window = _window;
  RionRuntimeWindowedGeometry current = [self captureWindowedGeometry];
  if (!geometry.valid || !current.valid || _destroyed || !window ||
      _window != window) {
    _windowedGeometryFailed = YES;
    [self scheduleContentLayoutNotification];
    return NO;
  }
  if (RionRuntimeWindowedGeometryMatches(geometry, current)) return YES;

  // Preserve the native outer top/left and the unobscured content size, not
  // Electron's raw content-view size or the transient full-size frame.
  NSRect frame = current.frame;
  frame.size.width += geometry.contentSize.width - current.contentSize.width;
  frame.size.height += geometry.contentSize.height - current.contentSize.height;
  frame.origin.x = NSMinX(geometry.frame);
  frame.origin.y = NSMaxY(geometry.frame) - NSHeight(frame);
  if (!std::isfinite(NSMinX(frame)) || !std::isfinite(NSMinY(frame)) ||
      !std::isfinite(NSWidth(frame)) || !std::isfinite(NSHeight(frame)) ||
      NSWidth(frame) <= 0 || NSHeight(frame) <= 0) {
    _windowedGeometryFailed = YES;
    [self scheduleContentLayoutNotification];
    return NO;
  }
  [window setFrame:frame display:NO];
  current = [self captureWindowedGeometry];
  const BOOL restored = !_destroyed && _window == window && current.valid &&
      (RionRuntimeWindowedGeometryMatches(geometry, current) || allowNativeFit);
  if (!restored) {
    // The existing invalid-layout callback rejects the owning presentation;
    // a failed native readback must never become a successful placement ACK.
    _windowedGeometryFailed = YES;
    [self scheduleContentLayoutNotification];
  }
  return restored;
}

- (void)performWindowedChromeMutation:(dispatch_block_t)mutation {
  if (_destroyed || !_window) return;
  if (_windowedGeometryMutationDepth > 0 || _fullscreenTransitionActive ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0) {
    mutation();
    return;
  }
  ++_windowedGeometryMutationDepth;
  @try {
    // Every synchronous chrome refresh owns its current geometry. In
    // particular, a deferred presentation rehost must retain a user's later
    // resize/move rather than replay the earlier fullscreen restore witness.
    const RionRuntimeWindowedGeometry geometry = [self captureWindowedGeometry];
    mutation();
    [self restoreWindowedGeometry:geometry allowNativeFit:NO];
  } @finally {
    --_windowedGeometryMutationDepth;
  }
}

- (void)captureFullscreenRestoreGeometry {
  if (_destroyed || !_window || _hasFullscreenRestoreGeometry ||
      _fullscreenTransitionActive ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0) return;
  // Explicit preparation and NSWindowWillEnterFullScreen may both enter here.
  // Only the first pre-mutation windowed state belongs to this transition.
  ++_windowedGeometryMutationDepth;
  @try {
    _fullscreenRestoreGeometry = [self captureWindowedGeometry];
    _hasFullscreenRestoreGeometry = _fullscreenRestoreGeometry.valid;
    NSScreen *screen = _window.screen;
    _fullscreenRestoreScreenNumber =
        [screen.deviceDescription[@"NSScreenNumber"] copy];
    _fullscreenRestoreScreenFrame = screen.frame;
    _fullscreenRestoreScreenScale = screen.backingScaleFactor;
    if (!_hasFullscreenRestoreGeometry) {
      _windowedGeometryFailed = YES;
      [self scheduleContentLayoutNotification];
    }
  } @finally {
    --_windowedGeometryMutationDepth;
  }
}

- (BOOL)fullscreenRestoreScreenIsCurrent {
  if (![_fullscreenRestoreScreenNumber isKindOfClass:NSNumber.class] ||
      _fullscreenRestoreScreenNumber.unsignedLongLongValue == 0 ||
      !std::isfinite(_fullscreenRestoreScreenScale) ||
      _fullscreenRestoreScreenScale <= 0 ||
      !std::isfinite(NSMinX(_fullscreenRestoreScreenFrame)) ||
      !std::isfinite(NSMinY(_fullscreenRestoreScreenFrame)) ||
      !std::isfinite(NSWidth(_fullscreenRestoreScreenFrame)) ||
      !std::isfinite(NSHeight(_fullscreenRestoreScreenFrame)) ||
      NSWidth(_fullscreenRestoreScreenFrame) <= 0 ||
      NSHeight(_fullscreenRestoreScreenFrame) <= 0) return NO;
  NSScreen *currentScreen = _window.screen;
  if (![currentScreen.deviceDescription[@"NSScreenNumber"]
          isEqual:_fullscreenRestoreScreenNumber] ||
      !NSEqualRects(currentScreen.frame, _fullscreenRestoreScreenFrame) ||
      currentScreen.backingScaleFactor != _fullscreenRestoreScreenScale) {
    return NO;
  }
  for (NSScreen *screen in NSScreen.screens) {
    if ([screen.deviceDescription[@"NSScreenNumber"]
            isEqual:_fullscreenRestoreScreenNumber]) {
      // A Space's workArea may change during fullscreen. Physical display
      // replacement, removal or scale/bounds changes invalidate old coordinates.
      return NSEqualRects(screen.frame, _fullscreenRestoreScreenFrame) &&
          screen.backingScaleFactor == _fullscreenRestoreScreenScale;
    }
  }
  return NO;
}

- (void)performFullscreenExitChromeMutation:(dispatch_block_t)mutation {
  if (_destroyed || !_window) return;
  if (!_hasFullscreenRestoreGeometry && !_fullscreenTransitionActive) {
    [self performWindowedChromeMutation:mutation];
    return;
  }
  const BOOL restoreCaptured = _hasFullscreenRestoreGeometry &&
      [self fullscreenRestoreScreenIsCurrent];
  ++_windowedGeometryMutationDepth;
  @try {
    mutation();
    if (restoreCaptured) {
      [self restoreWindowedGeometry:_fullscreenRestoreGeometry allowNativeFit:NO];
    }
  } @finally {
    --_windowedGeometryMutationDepth;
    _hasFullscreenRestoreGeometry = NO;
    _fullscreenRestoreScreenNumber = nil;
  }
}

- (void)emitWindowPlacementObservation {
  if (_destroyed || _windowedGeometryFailed || !_actionHandler ||
      _windowID.length == 0 ||
      _windowedGeometryMutationDepth > 0 ||
      (_fullscreenTransitionActive && !_fullscreenHostReady)) return;
  NSEvent *currentEvent = NSApp.currentEvent;
  BOOL keyboardTrigger = currentEvent.type == NSEventTypeKeyDown ||
      currentEvent.type == NSEventTypeKeyUp ||
      currentEvent.type == NSEventTypeFlagsChanged;
  NSResponder *firstResponder = _window.firstResponder;
  NSView *physicalTarget = [firstResponder isKindOfClass:NSView.class]
      ? RionRuntimePhysicalInputTarget((NSView *)firstResponder) : nil;
  NSString *responderCategory = physicalTarget
      ? @"roleSurface"
      : ([firstResponder isKindOfClass:NSText.class] ||
         [firstResponder isKindOfClass:NSTextView.class])
          ? @"nativeText"
          : @"nativeChrome";
  NSRect frame = _window.frame;
  NSDictionary *action = @{
    @"type" : @"windowPlacementChanged",
    @"sourceWindowId" : _windowID,
    @"placementDiagnostics" : @{
      @"zoomed" : @(_window.isZoomed),
      @"fullScreen" : @((_window.styleMask & NSWindowStyleMaskFullScreen) != 0),
      @"minimized" : @(_window.isMiniaturized),
      @"frameX" : @(frame.origin.x),
      @"frameY" : @(frame.origin.y),
      @"frameWidth" : @(frame.size.width),
      @"frameHeight" : @(frame.size.height),
      @"triggerEventType" : @(currentEvent ? currentEvent.type : 0),
      @"triggerKeyCode" : @(keyboardTrigger ? currentEvent.keyCode : UINT16_MAX),
      @"triggerModifierFlags" : @(keyboardTrigger
          ? currentEvent.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask
          : 0),
      @"firstResponderCategory" : responderCategory,
      @"physicalInputSequence" : [@(RionRuntimePhysicalInputSequence(
          physicalTarget)) stringValue]
    }
  };
#if defined(RION_DESKTOP_E2E)
  if (_resizeDiagnosticRecords) {
    NSMutableDictionary *diagnosticAction = [action mutableCopy];
    NSMutableDictionary *placementDiagnostics =
        [action[@"placementDiagnostics"] mutableCopy];
    placementDiagnostics[@"diagnosticResizeJournal"] =
        [self resizeDiagnosticJournal];
    diagnosticAction[@"placementDiagnostics"] = placementDiagnostics;
    action = diagnosticAction;
  }
#endif
  _actionHandler(action);
}

- (void)emitWindowFocusObservation {
  if (_destroyed || !_actionHandler || _windowID.length == 0) return;
  if (_initialWindowedPlacementPending && _window.isVisible &&
      !_fullscreenTransitionActive && _windowedGeometryMutationDepth == 0 &&
      !_windowedGeometryFailed &&
      (_window.styleMask & NSWindowStyleMaskFullScreen) == 0) {
    // Initial fitting may finish around Show without a later move receipt.
    // This first stable visible focus event owns one initial placement before
    // the unchanged focus action; later focus events never replay it.
    _initialWindowedPlacementPending = NO;
    [self emitWindowPlacementObservation];
  }
  NSDictionary *action = @{
    @"type" : @"windowFocusChanged",
    @"sourceWindowId" : _windowID,
    @"focused" : @(_window.isKeyWindow),
    @"minimized" : @(_window.isMiniaturized),
    @"visible" : @(_window.isVisible)
  };
  _actionHandler(action);
}

// AppKit posts this beside -windowDidFailToEnterFullScreen:, which only reaches
// Electron's window delegate. The SDK headers do not declare its name.
static NSNotificationName const RionWindowDidFailToEnterFullScreenNotification =
    @"NSWindowDidFailToEnterFullScreenNotification";

- (void)installWindowObservers {
  [_window addObserver:self
            forKeyPath:@"contentLayoutRect"
               options:NSKeyValueObservingOptionNew
               context:RionRuntimeContentLayoutObservationContext];
  _contentLayoutObserved = YES;

  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  __weak RionRuntimeTabsController *weakSelf = self;
  NSArray<NSNotificationName> *names = @[
    NSWindowDidResizeNotification,
    NSWindowDidMoveNotification,
    NSWindowDidEndLiveResizeNotification,
    NSWindowDidMiniaturizeNotification,
    NSWindowDidDeminiaturizeNotification,
    NSWindowDidChangeOcclusionStateNotification,
    NSWindowDidChangeBackingPropertiesNotification,
    NSWindowDidChangeScreenNotification,
    NSWindowDidBecomeKeyNotification,
    NSWindowDidResignKeyNotification,
    NSWindowWillEnterFullScreenNotification,
    NSWindowDidEnterFullScreenNotification,
    RionWindowDidFailToEnterFullScreenNotification,
    NSWindowWillExitFullScreenNotification,
    NSWindowDidExitFullScreenNotification
  ];
  for (NSNotificationName name in names) {
    id observer = [center addObserverForName:name
                                     object:_window
                                      queue:NSOperationQueue.mainQueue
                                 usingBlock:^(NSNotification *notification) {
      RionRuntimeTabsController *strongSelf = weakSelf;
      if (!strongSelf) return;
#if defined(RION_DESKTOP_E2E)
      const BOOL resizeNotification =
          [notification.name isEqualToString:NSWindowDidResizeNotification] ||
          [notification.name isEqualToString:NSWindowDidEndLiveResizeNotification];
      if (resizeNotification) [strongSelf
          recordResizeDiagnostic:[notification.name stringByAppendingString:@":before"]
          event:NSApp.currentEvent];
#endif
      if ([notification.name isEqualToString:NSWindowDidResizeNotification] ||
          [notification.name
              isEqualToString:NSWindowDidChangeBackingPropertiesNotification] ||
          [notification.name isEqualToString:NSWindowDidChangeScreenNotification]) {
        [strongSelf layoutTitlebarContent];
        if ([notification.name isEqualToString:NSWindowDidResizeNotification]) {
          [strongSelf scheduleContentLayoutNotification];
          BOOL zoomed = strongSelf->_window.isZoomed;
          if (!strongSelf->_fullscreenTransitionActive &&
              !strongSelf->_window.inLiveResize &&
              zoomed != strongSelf->_placementZoomed) {
            strongSelf->_placementZoomed = zoomed;
            [strongSelf emitWindowPlacementObservation];
          }
        } else {
          [strongSelf emitWindowPlacementObservation];
        }
      } else if ([notification.name isEqualToString:NSWindowDidMoveNotification] ||
                 [notification.name
                     isEqualToString:NSWindowDidEndLiveResizeNotification]) {
        if (!strongSelf->_fullscreenTransitionActive) {
          strongSelf->_placementZoomed = strongSelf->_window.isZoomed;
#if defined(RION_DESKTOP_E2E)
          if (resizeNotification) [strongSelf
              recordResizeDiagnostic:[notification.name stringByAppendingString:@":after"]
              event:NSApp.currentEvent];
#endif
          [strongSelf emitWindowPlacementObservation];
        }
      } else if ([notification.name
                     isEqualToString:NSWindowDidMiniaturizeNotification] ||
                 [notification.name
                     isEqualToString:NSWindowDidDeminiaturizeNotification]) {
        if (!strongSelf->_fullscreenTransitionActive) {
          [strongSelf emitWindowPlacementObservation];
        }
      } else if ([notification.name
                     isEqualToString:NSWindowDidChangeOcclusionStateNotification]) {
        if (strongSelf->_fullscreenHostReady &&
            (strongSelf->_window.occlusionState &
             NSWindowOcclusionStateVisible) != 0) {
          [strongSelf scheduleFullscreenHostRefresh];
        }
      } else if ([notification.name isEqualToString:NSWindowDidBecomeKeyNotification] ||
                 [notification.name isEqualToString:NSWindowDidResignKeyNotification]) {
        if ([notification.name isEqualToString:NSWindowDidResignKeyNotification]) {
          [strongSelf neutralizePhysicalModifiersForFocusLoss];
        } else {
          [strongSelf reassertPhysicalModifiersAfterFocusGain];
          if (strongSelf->_fullscreenHostReady) {
            [strongSelf scheduleFullscreenHostRefresh];
          }
        }
        if ([notification.name isEqualToString:NSWindowDidBecomeKeyNotification] &&
            !strongSelf->_fullscreenTransitionActive &&
            (strongSelf->_window.styleMask & NSWindowStyleMaskFullScreen) == 0) {
          [strongSelf captureWindowedTrafficLightFrames];
          [strongSelf hideResidualFullScreenTrafficLightOverlay];
        }
        [strongSelf updateWindowActiveState];
        [strongSelf emitWindowFocusObservation];
      } else if ([notification.name
                     isEqualToString:NSWindowWillEnterFullScreenNotification]) {
        // The runtime normally prepares the empty toolbar before asking the
        // native window to enter fullscreen. Keep this notification as a fallback
        // for native traffic-light initiated transitions.
        [strongSelf prepareForFullscreenTransition:YES];
      } else if ([notification.name
                     isEqualToString:NSWindowDidEnterFullScreenNotification]) {
        strongSelf->_fullscreenTransitionActive = YES;
        strongSelf->_fullscreenHostReady = YES;
        strongSelf->_placementZoomed = strongSelf->_window.isZoomed;
        [strongSelf updateFullscreenToolbarPresentationPolicy];
        // AppKit has already built NSToolbarFullScreenWindow. Never replace its
        // toolbar here; apply the final native visibility and frame geometry.
        [strongSelf attachAccessoryController];
        [strongSelf applyFullScreenPolicy];
        [strongSelf scheduleLiquidGlassTitlebarRehost];
        [strongSelf scheduleFullscreenHostRefresh];
        [strongSelf emitWindowPlacementObservation];
      } else if ([notification.name isEqualToString:
                     RionWindowDidFailToEnterFullScreenNotification]) {
        [strongSelf settleFailedFullscreenEntry];
      } else if ([notification.name
                     isEqualToString:NSWindowWillExitFullScreenNotification]) {
        strongSelf->_fullscreenHostReady = NO;
        [strongSelf detachTitlebarWidgetInsetOverrides];
        RionBindFullscreenReveal(strongSelf->_window, nil, NO, NO, nil);
        [strongSelf removeTrafficLightObservationRestoringState:NO];
        strongSelf->_toolbar.visible = NO;
        [strongSelf detachAccessoryController];
      } else if ([notification.name
                     isEqualToString:NSWindowDidExitFullScreenNotification]) {
        [strongSelf performFullscreenExitChromeMutation:^{
          strongSelf->_fullscreenTransitionActive = NO;
          strongSelf->_fullscreenHostReady = NO;
          strongSelf->_placementZoomed = strongSelf->_window.isZoomed;
          [strongSelf updateFullscreenToolbarPresentationPolicy];
          [strongSelf detachTitlebarWidgetInsetOverrides];
          if (!strongSelf->_previousFullSizeContentView) {
            strongSelf->_window.styleMask &=
                ~NSWindowStyleMaskFullSizeContentView;
          }
          // The fullscreen toolbar belongs to NSToolbarFullScreenWindow. Give
          // the normal titlebar a fresh toolbar as well; otherwise AppKit can
          // retain the fullscreen exit control in place of the three standard
          // traffic lights after the transition.
          [strongSelf restoreWindowedTitlebarHost];
          [strongSelf installFreshToolbarForWindowedMode];
          // Do not attach the trailing accessory in the same AppKit turn that
          // rebuilds the normal titlebar. On macOS 26 that races the standard
          // button layout and collapses the traffic lights into the temporary
          // fullscreen-exit pill. The scheduled rehost runs after AppKit has
          // established the windowed button geometry.
          [strongSelf applyLiquidGlassTitlebarAppearance];
        }];
        strongSelf->_placementZoomed = strongSelf->_window.isZoomed;
        [strongSelf scheduleLiquidGlassTitlebarRehost];
        [strongSelf emitWindowPlacementObservation];
      } else {
        [strongSelf applyFullScreenPolicy];
      }
#if defined(RION_DESKTOP_E2E)
      if (resizeNotification &&
          ![notification.name isEqualToString:NSWindowDidEndLiveResizeNotification]) [strongSelf
          recordResizeDiagnostic:[notification.name stringByAppendingString:@":after"]
          event:NSApp.currentEvent];
#endif
    }];
    [_windowObservers addObject:observer];
  }

#if defined(RION_DESKTOP_E2E)
  if (_resizeDiagnosticRecords) {
    id resizeStart = [center addObserverForName:NSWindowWillStartLiveResizeNotification
        object:_window queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *notification) {
      RionRuntimeTabsController *controller = weakSelf;
      [controller recordResizeDiagnostic:[notification.name stringByAppendingString:@":before"] event:NSApp.currentEvent];
      [controller recordResizeDiagnostic:[notification.name stringByAppendingString:@":after"] event:NSApp.currentEvent];
    }];
    [_windowObservers addObject:resizeStart];
  }
#endif

  _fullscreenSpaceObserver = [NSWorkspace.sharedWorkspace.notificationCenter
      addObserverForName:NSWorkspaceActiveSpaceDidChangeNotification
                  object:nil queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification *notification) {
    (void)notification;
    RionRuntimeTabsController *controller = weakSelf;
    if (controller && controller->_fullscreenHostReady &&
        controller->_window.isOnActiveSpace) {
      [controller scheduleFullscreenHostRefresh];
    }
  }];

  // AppKit posts this one on the workspace center, never the default center.
  _accessibilityDisplayObserver = [NSWorkspace.sharedWorkspace.notificationCenter
      addObserverForName:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
                  object:nil
                   queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification *notification) {
    (void)notification;
    [weakSelf updateWindowActiveState];
  }];
}

- (NSToolbar *)makeToolbarHost {
  NSToolbar *toolbar = [[NSToolbar alloc]
      initWithIdentifier:[NSString
          stringWithFormat:@"rion-runtime-tabs-%p-%@", self,
                           NSUUID.UUID.UUIDString]];
  toolbar.allowsUserCustomization = NO;
  toolbar.autosavesConfiguration = NO;
  toolbar.displayMode = NSToolbarDisplayModeIconOnly;
  RionDisableToolbarBaselineSeparator(toolbar);
  return toolbar;
}

- (NSToolbar *)makeWindowedToolbar {
  NSToolbar *toolbar = [self makeToolbarHost];
  toolbar.delegate = self;
  return toolbar;
}

- (NSToolbar *)makeFullScreenToolbar {
  // NSToolbarFullScreenWindow only needs an empty native host. Reusing the
  // windowed delegate inserts its 28pt layout spacer as a second visible row
  // underneath the accessory during AppKit's auto-hide reveal.
  return [self makeToolbarHost];
}

- (void)installPreparedToolbarForFullScreen {
  if (_destroyed || !_window) return;
  if (!_fullscreenToolbar) _fullscreenToolbar = [self makeFullScreenToolbar];
  _fullscreenToolbar.delegate = nil;
  // Keep the toolbar logically visible so AppKit can place it in its native
  // fullscreen companion host. AutoHideToolbar owns whether that host is on
  // screen; an explicitly hidden NSToolbar cannot be revealed at the edge.
  _fullscreenToolbar.visible = YES;
  _toolbar = _fullscreenToolbar;
  if (_window.toolbar != _toolbar) _window.toolbar = _toolbar;
  _toolbar.visible = YES;
}

- (void)installFreshToolbarForWindowedMode {
  if (_destroyed || !_window) return;
  [self removeTrafficLightObservationRestoringState:NO];
  _toolbar.delegate = nil;
  _toolbar = [self makeWindowedToolbar];
  _window.toolbar = _toolbar;
  _toolbar.visible = YES;
  // Prepare the next fullscreen host while the window is settled. It must
  // already exist before AppKit starts its next fullscreen transition.
  _fullscreenToolbar = [self makeFullScreenToolbar];
  [self restoreWindowedTrafficLightFrames];
}

- (void)restoreWindowedTitlebarHost {
  if (_destroyed || !_window) return;
  // Force AppKit to move the accessory out of NSToolbarFullScreenWindow.
  // Merely checking the browser window's controller array can leave the view
  // parented by the transition host even after DidExitFullScreen.
  [self detachAccessoryController];
  [self configureAccessoryForTitlebar];
  [self attachAccessoryController];
  _accessoryController.hidden = NO;
  _accessoryController.view.hidden = NO;
  _accessoryController.view.alphaValue = 1.0;
  [self layoutTitlebarContent];
}

- (void)captureWindowedTrafficLightFrames {
  if (_destroyed || !_window) return;
  for (NSNumber *buttonType in @[
         @(NSWindowCloseButton),
         @(NSWindowMiniaturizeButton),
         @(NSWindowZoomButton)
       ]) {
    NSButton *button =
        [_window standardWindowButton:(NSWindowButton)buttonType.integerValue];
    if (button && !NSIsEmptyRect(button.frame)) {
      _windowedTrafficLightFrames[buttonType] = [NSValue valueWithRect:button.frame];
    }
  }
}

- (void)restoreWindowedTrafficLightFrames {
  if (_destroyed || !_window) return;
  for (NSNumber *buttonType in @[
         @(NSWindowCloseButton),
         @(NSWindowMiniaturizeButton),
         @(NSWindowZoomButton)
       ]) {
    NSButton *button =
        [_window standardWindowButton:(NSWindowButton)buttonType.integerValue];
    NSValue *frame = _windowedTrafficLightFrames[buttonType];
    if (button && frame) button.frame = frame.rectValue;
    button.state = NSControlStateValueOff;
    button.hidden = NO;
    button.alphaValue = 1.0;
    button.needsDisplay = YES;
    button.superview.needsLayout = YES;
    button.superview.needsDisplay = YES;
  }
  [[_window standardWindowButton:NSWindowCloseButton].superview
      layoutSubtreeIfNeeded];
  [self hideResidualFullScreenTrafficLightOverlay];
}

- (void)hideResidualFullScreenTrafficLightOverlay {
  if (_destroyed || !_window ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0) {
    return;
  }

  NSButton *closeButton = [_window standardWindowButton:NSWindowCloseButton];
  NSButton *minimizeButton =
      [_window standardWindowButton:NSWindowMiniaturizeButton];
  NSButton *zoomButton = [_window standardWindowButton:NSWindowZoomButton];
  if (!closeButton || !minimizeButton || !zoomButton) return;
  NSArray<NSButton *> *buttons = @[ closeButton, minimizeButton, zoomButton ];
  NSView *titlebar = buttons.firstObject.superview;
  if (!titlebar) return;

  NSRect clusterFrame = NSZeroRect;
  for (NSButton *button in buttons) {
    if (!button || button.superview != titlebar) return;
    clusterFrame = NSIsEmptyRect(clusterFrame)
        ? button.frame
        : NSUnionRect(clusterFrame, button.frame);
  }

  for (NSView *subview in titlebar.subviews) {
    if (subview == closeButton || subview == minimizeButton ||
        subview == zoomButton || subview.hidden ||
        !NSIntersectsRect(subview.frame, clusterFrame)) {
      continue;
    }
    // macOS 26 can retain its narrow fullscreen-exit overlay after the window
    // has returned to normal mode. It is the only non-button titlebar child
    // whose bounds cover just the traffic-light cluster; wide toolbar,
    // backdrop and accessory views are deliberately excluded.
    if (subview.frame.size.width <= _stableTrafficLightReserveWidth &&
        subview.frame.size.height <= kRionTitlebarHeight) {
      [subview removeFromSuperview];
    }
  }
}

- (void)applyLiquidGlassTitlebarAppearance {
  if (_destroyed || !_window) return;

  // These values are deliberately shared by windowed and fullscreen modes.
  // AppKit may reset parts of the titlebar while moving an accessory into the
  // fullscreen toolbar window, so keep this as the single appearance source.
  _window.titleVisibility = NSWindowTitleHidden;
  _window.titlebarAppearsTransparent = YES;
  if (@available(macOS 11.0, *)) {
    _window.toolbarStyle = NSWindowToolbarStyleUnifiedCompact;
    _window.titlebarSeparatorStyle = NSTitlebarSeparatorStyleNone;
  }

  _toolbar.allowsUserCustomization = NO;
  _toolbar.autosavesConfiguration = NO;
  _toolbar.displayMode = NSToolbarDisplayModeIconOnly;
  RionDisableToolbarBaselineSeparator(_toolbar);

  _titlebarBackdrop.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  _titlebarBackdrop.material = NSVisualEffectMaterialHeaderView;
  _titlebarBackdrop.state = NSVisualEffectStateFollowsWindowActiveState;
  [self updateWindowActiveState];
}

- (void)configureAccessoryForTitlebar {
  if (_destroyed || !_window || !_accessoryController) return;

  // A trailing accessory shares the unified titlebar row with AppKit's window
  // controls. Bottom is intentionally avoided because it creates a second row;
  // fullscreen visibility is owned by NSToolbar and presentation options.
  _accessoryController.layoutAttribute = NSLayoutAttributeTrailing;
  _accessoryController.fullScreenMinHeight = 0;
}

- (void)scheduleLiquidGlassTitlebarRehost {
  __weak RionRuntimeTabsController *weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    RionRuntimeTabsController *strongSelf = weakSelf;
    if (!strongSelf || strongSelf->_destroyed || !strongSelf->_window) return;

    [strongSelf performWindowedChromeMutation:^{
      // The WebView host can finish its own fullscreen transition after AppKit's
      // did-enter/did-exit notification. Reinstall the same toolbar and accessory
      // after both directions so neither mode briefly inherits default metrics.
      BOOL fullScreen = strongSelf->_fullscreenTransitionActive ||
          (strongSelf->_window.styleMask & NSWindowStyleMaskFullScreen) != 0;
      if (strongSelf->_window.toolbar != strongSelf->_toolbar) {
        strongSelf->_window.toolbar = strongSelf->_toolbar;
      }
      [strongSelf applyFullScreenPolicy];
      if (!fullScreen) {
        [strongSelf restoreWindowedTrafficLightFrames];
        dispatch_async(dispatch_get_main_queue(), ^{
          [weakSelf restoreWindowedTrafficLightFrames];
        });
        dispatch_after(
            dispatch_time(DISPATCH_TIME_NOW,
                          (int64_t)(1000 * NSEC_PER_MSEC)),
            dispatch_get_main_queue(), ^{
          RionRuntimeTabsController *settledSelf = weakSelf;
          if (!settledSelf || settledSelf->_destroyed ||
              settledSelf->_fullscreenTransitionActive ||
              (settledSelf->_window.styleMask & NSWindowStyleMaskFullScreen) != 0) {
            return;
          }
          // AppKit 26 can recreate its transient fullscreen-exit overlay near
          // the end of the post-notification titlebar animation. Run one
          // event-triggered settled pass after that animation; this is
          // intentionally not a cursor or timer poll.
          [settledSelf settleWindowedTitlebarAfterFullScreenExit];
        });
      }
    }];
  });
}

- (void)settleWindowedTitlebarAfterFullScreenExit {
  if (_destroyed || !_window || _fullscreenTransitionActive ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0) {
    return;
  }

  // On macOS 26 the accessory can remain parented by AppKit's transition host
  // after DidExitFullScreen. Detach only the Rion-owned accessory and replace
  // only the Rion-owned toolbar. The private NSToolbarFullScreenWindow belongs
  // to AppKit; ordering that window out during Space teardown can synchronously
  // stall Electron's UI/IPC thread even after Core observed normal placement.
  [self performWindowedChromeMutation:^{
    [self detachAccessoryController];

    [self installFreshToolbarForWindowedMode];
    [self applyLiquidGlassTitlebarAppearance];
    [self applyFullScreenPolicy];
    [self restoreWindowedTrafficLightFrames];
  }];

  // AppKit 26 performs one last titlebar layout after a fresh NSToolbar is
  // assigned. Reattach the accessory after that turn so it cannot finish
  // hidden behind the toolbar host.
  __weak RionRuntimeTabsController *weakSelf = self;
  dispatch_after(
      dispatch_time(DISPATCH_TIME_NOW, (int64_t)(100 * NSEC_PER_MSEC)),
      dispatch_get_main_queue(), ^{
    RionRuntimeTabsController *strongSelf = weakSelf;
    if (!strongSelf || strongSelf->_destroyed ||
        strongSelf->_fullscreenTransitionActive ||
        (strongSelf->_window.styleMask & NSWindowStyleMaskFullScreen) != 0) {
      return;
    }
    [strongSelf performWindowedChromeMutation:^{
      [strongSelf restoreWindowedTitlebarHost];
      [strongSelf restoreWindowedTrafficLightFrames];
    }];
  });
}

- (nullable NSView *)toolbarHostView {
  if (!_toolbar) return nil;
  @try {
    id candidate = [_toolbar valueForKey:@"_toolbarView"];
    return [candidate isKindOfClass:NSView.class] ? candidate : nil;
  } @catch (__unused NSException *exception) {
    return nil;
  }
}

- (void)displayTitlebarHostIfNeeded {
  if (_destroyed || !_window || !_toolbar || !_accessoryController) return;

  NSWindow *titlebarHost = _accessoryController.view.window;
  BOOL fullScreen = _fullscreenTransitionActive ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0;
  if (fullScreen && RionShouldPinFullscreenToolbar(
          self.alwaysShowInFullScreen, self.revealLocked) && _toolbar.visible && titlebarHost &&
      titlebarHost != _window && !titlebarHost.isVisible) {
    // Auto-hide orders AppKit's auxiliary toolbar host out. A later live
    // switch to pinned must explicitly restore that same host; redrawing its
    // views alone does not make the window visible again.
    [titlebarHost orderFront:nil];
  }
  if (fullScreen && RionShouldPinFullscreenToolbar(
          self.alwaysShowInFullScreen, self.revealLocked) && _toolbar.visible) {
    // AppKit retains the accessory controller while its auto-hide host is
    // offscreen, but may leave one of the private clip/container ancestors
    // hidden after the preference changes to pinned. Reveal the existing
    // hierarchy in place; detaching would discard AppKit's fullscreen clip
    // view and recreate the blank titlebar row.
    RionRevealViewHierarchyInHost(_accessoryController.view, titlebarHost);
  }
  [_toolbar validateVisibleItems];
  if (_toolbar.visible) [self orderToolbarBelowAccessory];
  NSView *toolbarView = [self toolbarHostView];
  [toolbarView.superview layoutSubtreeIfNeeded];
  [_accessoryController.view layoutSubtreeIfNeeded];
  [_window.contentView.superview layoutSubtreeIfNeeded];
  [toolbarView displayIfNeeded];
  [_accessoryController.view displayIfNeeded];
  [_window displayIfNeeded];
  if (fullScreen && RionShouldPinFullscreenToolbar(
          self.alwaysShowInFullScreen, self.revealLocked) && _toolbar.visible) {
    // Force-visible policy alone leaves AppKit's companion reveal fraction at
    // zero after returning from another Space. Pin the existing native host;
    // auto-hide continues to own future top-edge reveal when the companion
    // host is offscreen.
    RionPresentFullscreenToolbarReveal(_window);
  }
}

- (BOOL)orderToolbarBelowAccessory {
  if (_destroyed || !_window || !_toolbar) return NO;
  // NSToolbar's host view and titlebar accessories are siblings. AppKit puts
  // the toolbar host back above the accessory whenever it is revealed; on
  // macOS 26 that covers the Liquid Glass tabs with the fullscreen-exit pill.
  // Resolve the private view dynamically so older SDKs keep compiling.
  NSView *toolbarView = [self toolbarHostView];
  if (!toolbarView.superview) return NO;
  [toolbarView.superview addSubview:toolbarView
                         positioned:NSWindowBelow
                         relativeTo:nil];
  return YES;
}

- (void)revealToolbarAndOrderBelowAccessory {
  if (_destroyed || !_window || !_toolbar) return;

  _toolbar.visible = YES;
  if (![self orderToolbarBelowAccessory]) {
    BOOL fullScreen = _fullscreenTransitionActive ||
        (_window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    if (!fullScreen) {
      // Re-adding is safe in the settled windowed host. In fullscreen AppKit
      // owns a clip view for bottom accessories, so never detach it merely to
      // repair z-order; viewDidAppear schedules a non-destructive refresh.
      [self detachAccessoryController];
      [self attachAccessoryController];
    }
  }
}

- (void)attachAccessoryController {
  if (_destroyed || !_window || !_accessoryController) return;
  if (![_window.titlebarAccessoryViewControllers
          containsObject:_accessoryController]) {
    [_window addTitlebarAccessoryViewController:_accessoryController];
  }
}

- (void)detachAccessoryController {
  if (!_window || !_accessoryController) return;
  NSUInteger index = [_window.titlebarAccessoryViewControllers
      indexOfObjectIdenticalTo:_accessoryController];
  if (index != NSNotFound) {
    [_window removeTitlebarAccessoryViewControllerAtIndex:index];
  } else {
    [_accessoryController removeFromParentViewController];
  }
}

- (CGFloat)trafficLightReserveWidth {
  BOOL fullScreen = _fullscreenTransitionActive ||
      (_window.styleMask & NSWindowStyleMaskFullScreen) != 0;
  if (fullScreen) return _stableTrafficLightReserveWidth;

  CGFloat maximumX = 0;
  for (NSNumber *buttonType in @[
         @(NSWindowCloseButton),
         @(NSWindowMiniaturizeButton),
         @(NSWindowZoomButton)
       ]) {
    NSButton *button =
        [_window standardWindowButton:(NSWindowButton)buttonType.integerValue];
    if (!button || !button.superview || button.hidden || button.alphaValue <= 0) continue;
    NSRect windowRect = [button.superview convertRect:button.frame toView:nil];
    maximumX = MAX(maximumX, NSMaxX(windowRect));
  }
  if (maximumX > 0) {
    _stableTrafficLightReserveWidth = ceil(maximumX + 8.0);
  }
  return _stableTrafficLightReserveWidth;
}

- (NSView *)tabSurfaceOverlayHost {
  return _clusterContent;
}

- (void)setWindowName:(nullable NSString *)windowName {
  if (_destroyed) return;
  NSString *name = [windowName stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet];
  _windowNameField.stringValue = name ?: @"";
  _windowNameField.toolTip = name.length > 0 ? name : nil;
  _windowNameField.accessibilityLabel = name.length > 0 ? name : nil;
  _windowNameField.hidden = name.length == 0;
  [self layoutTitlebarContent];
}

- (nullable NSString *)windowName {
  return _windowNameField.hidden ? nil : _windowNameField.stringValue;
}

- (BOOL)usesPopupOnlyPresentation {
  if (_destroyed || _tabItems.count != 1 || _tabModelsByIdentifier.count != 1) {
    return NO;
  }
  RionRuntimeTabItemView *item = _tabItems.firstObject;
  RionRuntimeTabModel *model = _tabModelsByIdentifier[item.tabIdentifier];
  return model && [model.type isEqualToString:@"popup"];
}

- (void)layoutTitlebarContent {
  if (_destroyed || !_window) return;
  _tabLayoutPending = NO;
  NSView *root = _accessoryController.view;
  CGFloat rootWidth = MAX(1.0, _window.frame.size.width);
  CGFloat rootHeight = kRionTitlebarHeight;
  root.frame = NSMakeRect(0, 0, rootWidth, rootHeight);
  _titlebarBackdrop.frame = root.bounds;

  CGFloat leadingInset = [self trafficLightReserveWidth] + kRionRootLeadingInset;
  CGFloat windowNameWidth = 0;
  if (!_windowNameField.hidden) {
    windowNameWidth = RionRuntimeWindowNameWidth(
        _windowNameField.intrinsicContentSize.width);
    _windowNameField.frame = NSMakeRect(
        leadingInset, MAX(0, (rootHeight - kRionTabHeight) / 2.0),
        windowNameWidth, kRionTabHeight);
    leadingInset += windowNameWidth + kRionWindowNameTrailingSpacing;
  } else {
    _windowNameField.frame = NSZeroRect;
  }
  BOOL popupOnly = [self usesPopupOnlyPresentation];
  _clusterContainer.hidden = popupOnly;
  _tabScrollView.hidden = popupOnly;
  _tabCanvas.accessibilityElement = !popupOnly;
  ((RionRuntimeTabsRootView *)root).tabAccessibilityGroup =
      popupOnly ? nil : _tabCanvas;
  _addSurface.hidden = popupOnly;
  _addButton.enabled = !popupOnly;
  _addButton.accessibilityElement = !popupOnly;
  for (RionRuntimeTabItemView *item in _tabItems) {
    item.hidden = popupOnly;
    item.accessibilityElement = !popupOnly;
  }
  for (RionRuntimeSurfaceView *surface in _tabSurfaces) {
    surface.hidden = popupOnly;
  }
  if (popupOnly) {
    _clusterContainer.frame = NSZeroRect;
    _clusterEffectContainer.frame = NSZeroRect;
    _clusterContent.frame = NSZeroRect;
    _tabScrollView.frame = NSZeroRect;
    _tabCanvas.frame = NSZeroRect;
    _scrollLeftSurface.hidden = YES;
    _scrollLeftSurface.frame = NSZeroRect;
    _scrollRightSurface.hidden = YES;
    _scrollRightSurface.frame = NSZeroRect;
    _addSurface.frame = NSZeroRect;
    _tabCanvas.tabAccessibilityChildren = @[];
    [self hideInsertionIndicator];
    [self hideExternalDragGhost];
    [self resetTabDragInsertionState];
    [self stopTabDragEdgeScroll];
    return;
  }
  CGFloat availableWithoutScrollControls = MAX(
      0,
      rootWidth - leadingInset - kRionRootTrailingDraggableWidth -
          kRionTabHeight - kRionAddButtonSpacing);
  std::vector<CGFloat> preferredSlotWidths;
  std::vector<NSInteger> slotTabIndexes;
  BOOL insertedGhost = NO;
  for (NSUInteger index = 0; index < _tabItems.count; ++index) {
    RionRuntimeTabItemView *item = _tabItems[index];
    if (_externalDragGhostWidth > 0 && !insertedGhost &&
        [_externalDragGhostBeforeIdentifier
            isEqualToString:item.tabIdentifier]) {
      preferredSlotWidths.push_back(_externalDragGhostWidth);
      slotTabIndexes.push_back(-1);
      insertedGhost = YES;
    }
    preferredSlotWidths.push_back(item.preferredWidth);
    slotTabIndexes.push_back((NSInteger)index);
  }
  if (_externalDragGhostWidth > 0 && !insertedGhost) {
    preferredSlotWidths.push_back(_externalDragGhostWidth);
    slotTabIndexes.push_back(-1);
  }
  RionRuntimeTabWidthLayout widthLayout = RionRuntimeResolveTabWidths(
      preferredSlotWidths, availableWithoutScrollControls,
      _window.backingScaleFactor);
  std::vector<CGFloat> resolvedTabWidths(
      _tabItems.count, kRionTabCompactMinimumWidth);
  CGFloat resolvedGhostWidth = 0;
  for (size_t slot = 0; slot < slotTabIndexes.size(); ++slot) {
    NSInteger tabIndex = slotTabIndexes[slot];
    if (tabIndex < 0) {
      resolvedGhostWidth = widthLayout.widths[slot];
    } else {
      resolvedTabWidths[(NSUInteger)tabIndex] = widthLayout.widths[slot];
    }
  }
  _externalDragGhostLayoutWidth = resolvedGhostWidth;
  CGFloat tabsWidth = widthLayout.contentWidth;
  BOOL overflowing = widthLayout.overflowing;
  CGFloat fusionInset = overflowing ? kRionTabScrollFusionInset : 0;
  CGFloat canvasWidth = tabsWidth + 2.0 * fusionInset;
  CGFloat viewportWidth = MIN(canvasWidth, availableWithoutScrollControls);
  CGFloat verticalInset = MAX(0, (rootHeight - kRionTabHeight) / 2.0);
  RionRuntimeLayoutTabClusterViews(
      _clusterContainer, _clusterEffectContainer, _clusterContent,
      NSMakeRect(leadingInset, verticalInset, viewportWidth,
                 kRionTabHeight));
  _scrollLeftSurface.hidden = !overflowing;
  _scrollRightSurface.hidden = !overflowing;
  if (overflowing) {
    _scrollLeftSurface.frame =
        NSMakeRect(0, 0, kRionTabScrollButtonWidth, kRionTabHeight);
    _scrollLeftButton.frame = _scrollLeftSurface.bounds;
    _scrollRightSurface.frame =
        NSMakeRect(MAX(0, viewportWidth - kRionTabScrollButtonWidth), 0,
                   kRionTabScrollButtonWidth, kRionTabHeight);
    _scrollRightButton.frame = _scrollRightSurface.bounds;
  } else {
    _scrollLeftSurface.frame = NSZeroRect;
    _scrollRightSurface.frame = NSZeroRect;
  }
  _tabScrollView.frame = _clusterContent.bounds;
  _tabCanvas.frame = NSMakeRect(0, 0, MAX(canvasWidth, viewportWidth),
                                kRionTabHeight);

  CGFloat x = fusionInset;
  for (NSUInteger index = 0; index < _tabItems.count; ++index) {
    RionRuntimeTabItemView *item = _tabItems[index];
    RionRuntimeSurfaceView *surface = _tabSurfaces[index];
    CGFloat width = resolvedTabWidths[index];
    item.layoutWidth = width;
    if (_externalDragGhostWidth > 0 &&
        [_externalDragGhostBeforeIdentifier
            isEqualToString:item.tabIdentifier]) {
      x += resolvedGhostWidth + kRionTabSpacing;
    }
    BOOL lifted = _dragSurfaceOverlayActive &&
        [_dragPlaceholderTabIdentifier isEqualToString:item.tabIdentifier];
    NSRect canvasFrame = NSMakeRect(lifted ? _dragSurfaceCanvasX : x, 0,
                                    width, kRionTabHeight);
    if (lifted) {
      NSView *overlayHost = [self tabSurfaceOverlayHost];
      NSRect overlayFrame = [overlayHost convertRect:canvasFrame
                                            fromView:_tabCanvas];
      [overlayHost addSubview:surface
                   positioned:NSWindowAbove
                   relativeTo:nil];
      surface.frame = overlayFrame;
    } else {
      [_tabCanvas addSubview:surface positioned:NSWindowAbove relativeTo:nil];
      surface.frame = canvasFrame;
    }
    // RionRuntimeSurfaceView owns the item's frame because edge cropping moves
    // the full-width tab inside a smaller glass host. Do not reset it here or
    // AppKit will re-layout the title and accessories at the cropped width.
    [surface layoutSubtreeIfNeeded];
    [item layoutSubtreeIfNeeded];
    x += width + kRionTabSpacing;
  }
  CGFloat tabsEndX = leadingInset + viewportWidth;
  _addSurface.frame = NSMakeRect(tabsEndX + kRionAddButtonSpacing,
                                 verticalInset, kRionTabHeight, kRionTabHeight);
  _addButton.frame = _addSurface.bounds;

  if (!_dragSurfaceOverlayActive) {
    [self scrollActiveTabIntoView];
  }
  // Liquid Glass may promote the visual tab contents through a private
  // titlebar hierarchy. Keep the semantic AX order explicit and driven by the
  // same native projection, independent of that visual rehosting.
  _tabCanvas.tabAccessibilityChildren = [_tabItems copy];
  [self updateTabScrollButtonState];
  [self updateTabEdgeFadeMasks];
}

NS_ASSUME_NONNULL_END
