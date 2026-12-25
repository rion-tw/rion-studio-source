NS_ASSUME_NONNULL_BEGIN

static NSArray<NSString *> *RionRuntimeTabStripLabelKeys(void) {
  return @[
    @"closeTab", @"openLauncher", @"playingAudio", @"scrollLeft", @"scrollRight",
    @"statusActivating", @"statusDegraded", @"statusFailed", @"tabMuted"
  ];
}

static void RionRuntimeLabelButton(NSButton *button, NSString *label) {
  button.toolTip = label;
  button.accessibilityLabel = label;
}

// Labels and audio never change a tab's width or order, so this leaves the strip
// layout to the order commit that ends a projection.
- (BOOL)updateTabMetadata:(NSDictionary<NSString *, id> *)metadata {
  NSDictionary<NSString *, NSString *> *labels = metadata[@"labels"];
  NSDictionary<NSString *, NSDictionary *> *audioByTab = metadata[@"tabs"];
  if (_destroyed || ![labels isKindOfClass:NSDictionary.class] ||
      ![audioByTab isKindOfClass:NSDictionary.class] ||
      audioByTab.count != _tabModelsByIdentifier.count) return NO;
  for (NSString *key in RionRuntimeTabStripLabelKeys()) {
    if (![labels[key] isKindOfClass:NSString.class] || labels[key].length == 0) return NO;
  }
  for (NSString *tabID in audioByTab) {
    NSDictionary *audio = audioByTab[tabID];
    if (!_tabModelsByIdentifier[tabID] || !_tabItemsByIdentifier[tabID] ||
        ![audio isKindOfClass:NSDictionary.class] ||
        ![audio[@"audible"] isKindOfClass:NSNumber.class] ||
        ![audio[@"audioMuted"] isKindOfClass:NSNumber.class]) return NO;
  }
  const BOOL relabeled = ![labels isEqualToDictionary:_tabStripLabels];
  if (relabeled) {
    _tabStripLabels = [labels copy];
    RionRuntimeLabelButton(_addButton, labels[@"openLauncher"]);
    RionRuntimeLabelButton(_scrollLeftButton, labels[@"scrollLeft"]);
    RionRuntimeLabelButton(_scrollRightButton, labels[@"scrollRight"]);
  }
  for (NSString *tabID in audioByTab) {
    RionRuntimeTabModel *tab = _tabModelsByIdentifier[tabID];
    const BOOL audible = [audioByTab[tabID][@"audible"] boolValue];
    const BOOL audioMuted = [audioByTab[tabID][@"audioMuted"] boolValue];
    if (!relabeled && tab.audible == audible && tab.audioMuted == audioMuted) continue;
    tab.audible = audible;
    tab.audioMuted = audioMuted;
    RionRuntimeTabItemView *item = _tabItemsByIdentifier[tabID];
    [item configureWithTab:tab
                     image:[self imageForTab:tab]
        hideTabCloseButton:_alwaysHideTabCloseButton
                    labels:_tabStripLabels
              windowActive:_window.isKeyWindow];
  }
  if (relabeled) [self updateStatusForActiveTab];
  return YES;
}

bool rion_runtime_tabs_update_metadata(void * _Nullable rawController,
                                       const char *metadataJSON) {
  @autoreleasepool {
    if (!NSThread.isMainThread || !rawController || !metadataJSON) return false;
    NSData *data = [RionStringFromUTF8(metadataJSON)
        dataUsingEncoding:NSUTF8StringEncoding];
    id metadata = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil]
                       : nil;
    if (![metadata isKindOfClass:NSDictionary.class]) return false;
    return [(__bridge RionRuntimeTabsController *)rawController
        updateTabMetadata:metadata];
  }
}

// Needs the main thread: it drives a real controller on a window that is never
// ordered in.
bool rion_runtime_tabs_metadata_self_test(void) {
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
    RionRuntimeTabsController *controller = [[RionRuntimeTabsController alloc]
              initWithWindow:window
            windowIdentifier:@"window-probe"
               actionHandler:^(NSDictionary<NSString *, id> *action) { (void)action; }
        contentLayoutHandler:^(RionRuntimeContentLayout layout) { (void)layout; }];
    if (!controller) return false;
    NSDictionary * (^labelsWithPrefix)(NSString *) = ^(NSString *prefix) {
      NSMutableDictionary *labels = [NSMutableDictionary dictionary];
      for (NSString *key in RionRuntimeTabStripLabelKeys()) {
        labels[key] = [prefix stringByAppendingString:key];
      }
      return [labels copy];
    };
    BOOL (^project)(NSDictionary *, NSDictionary *, BOOL, BOOL) =
        ^BOOL(NSDictionary *labels, NSDictionary *phases, BOOL audible, BOOL muted) {
      NSArray<NSString *> *tabs = @[ @"tab-a", @"tab-b" ];
      for (NSString *tabID in tabs) {
        [controller ensureTabIdentifier:tabID name:tabID phase:phases[tabID] type:@"role"
                      workspaceTemplate:nil windowIdentifier:@"window-probe"];
      }
      NSDictionary *silent = @{ @"audible" : @NO, @"audioMuted" : @NO };
      BOOL applied = [controller updateTabMetadata:@{
        @"labels" : labels,
        @"tabs" : @{
          @"tab-a" : @{ @"audible" : @(audible), @"audioMuted" : @(muted) },
          @"tab-b" : silent
        }
      }];
      // The order commit still owns the projection's only strip layout.
      const BOOL layoutPending = controller->_tabLayoutPending;
      [controller commitTabIdentifiers:tabs];
      [controller setActiveTabIdentifier:@"tab-a"];
      return applied && layoutPending && !controller->_tabLayoutPending;
    };
    BOOL (^labeled)(NSButton *, NSString *) = ^BOOL(NSButton *button, NSString *label) {
      return [button.toolTip isEqualToString:label] &&
          [button.accessibilityLabel isEqualToString:label];
    };
    BOOL (^shows)(NSString *, NSString *) = ^BOOL(NSString *tabID, NSString *tooltip) {
      for (NSView *view in controller->_tabItemsByIdentifier[tabID].subviews) {
        if (!view.hidden && [view.toolTip isEqualToString:tooltip]) return YES;
      }
      return NO;
    };
    NSString * (^described)(NSString *) = ^NSString *(NSString *tabID) {
      return controller->_tabItemsByIdentifier[tabID].accessibilityLabel;
    };
    NSDictionary *ready = @{ @"tab-a" : @"ready", @"tab-b" : @"ready" };

    BOOL valid = project(labelsWithPrefix(@"1:"), ready, NO, NO) &&
        labeled(controller->_addButton, @"1:openLauncher") &&
        labeled(controller->_scrollLeftButton, @"1:scrollLeft") &&
        labeled(controller->_scrollRightButton, @"1:scrollRight") &&
        shows(@"tab-a", @"1:closeTab") && [described(@"tab-a") isEqualToString:@"tab-a"];
    valid = valid && project(labelsWithPrefix(@"1:"), ready, YES, NO) &&
        shows(@"tab-a", @"1:playingAudio") && !shows(@"tab-b", @"1:playingAudio") &&
        [described(@"tab-a") isEqualToString:@"tab-a, 1:playingAudio"];
    // Muted wins over playing, and a language change alone relabels everything.
    valid = valid && project(labelsWithPrefix(@"2:"), ready, YES, YES) &&
        labeled(controller->_addButton, @"2:openLauncher") &&
        shows(@"tab-a", @"2:tabMuted") && !shows(@"tab-a", @"2:playingAudio") &&
        shows(@"tab-b", @"2:closeTab") &&
        [described(@"tab-a") isEqualToString:@"tab-a, 2:tabMuted"];
    valid = valid && project(labelsWithPrefix(@"2:"),
                             @{ @"tab-a" : @"loading", @"tab-b" : @"failed" }, NO, NO) &&
        shows(@"tab-a", @"2:statusActivating") && shows(@"tab-b", @"2:statusFailed") &&
        [controller->_statusBackdrop.accessibilityLabel
            isEqualToString:@"tab-a, 2:statusActivating"] &&
        [described(@"tab-a") isEqualToString:@"tab-a"];
    // A held drag previews its order before Core projects it; metadata keeps it.
    NSDictionary *muted = @{ @"audible" : @NO, @"audioMuted" : @YES };
    valid = valid && [controller previewDragTabIdentifier:@"tab-a" beforeIdentifier:nil] &&
        [controller updateTabMetadata:@{
          @"labels" : labelsWithPrefix(@"2:"),
          @"tabs" : @{ @"tab-a" : muted, @"tab-b" : muted }
        }] && shows(@"tab-a", @"2:tabMuted") && !controller->_tabLayoutPending &&
        [controller->_tabItems.firstObject.tabIdentifier isEqualToString:@"tab-b"];
    NSMutableDictionary *incomplete = [labelsWithPrefix(@"3:") mutableCopy];
    [incomplete removeObjectForKey:@"tabMuted"];
    valid = valid && ![controller updateTabMetadata:@{
      @"labels" : incomplete,
      @"tabs" : @{
        @"tab-a" : @{ @"audible" : @NO, @"audioMuted" : @NO },
        @"tab-b" : @{ @"audible" : @NO, @"audioMuted" : @NO }
      }
    }] && labeled(controller->_addButton, @"2:openLauncher");
    [controller destroy];
    [window close];
    return valid;
  }
}

NS_ASSUME_NONNULL_END
