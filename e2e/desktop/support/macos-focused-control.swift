import ApplicationServices
import AppKit
func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}
guard CommandLine.arguments.count == 5,
      let targetPid = pid_t(CommandLine.arguments[1]), targetPid > 1,
      ["accessibility", "physical"].contains(CommandLine.arguments[3]) else {
  fail("focused control requires pid, label, interaction and accessibility role")
}
let expectedLabel = CommandLine.arguments[2]
let useAccessibilityAction = CommandLine.arguments[3] == "accessibility"
let expectedRole = CommandLine.arguments[4]
let appKitWindowPrefix = "com.rionstudio.runtime.appkit-window.v1:"
let application = AXUIElementCreateApplication(targetPid)

guard let targetApplication = NSRunningApplication(processIdentifier: targetPid) else {
  fail("exact Rion application is unavailable")
}
guard targetApplication.isActive else {
  fail("exact Rion application lost foreground before visible control input")
}

func normalizedLabel(_ value: String) -> String {
  value.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ").lowercased()
}

func stringAttribute(_ element: AXUIElement, _ attribute: CFString) -> String? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success else {
    return nil
  }
  return value as? String
}

func boolAttribute(_ element: AXUIElement, _ attribute: CFString) -> Bool {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
      let number = value as? NSNumber else {
    return false
  }
  return number.boolValue
}

func elementArrayAttribute(
  _ element: AXUIElement,
  _ attribute: CFString
) -> [AXUIElement] {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
      let elements = value as? [AXUIElement] else {
    return []
  }
  return elements
}

func pointAttribute(_ element: AXUIElement, _ attribute: CFString) -> CGPoint? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
      let rawValue = value,
      CFGetTypeID(rawValue) == AXValueGetTypeID() else {
    return nil
  }
  let axValue = rawValue as! AXValue
  guard AXValueGetType(axValue) == .cgPoint else { return nil }
  var point = CGPoint.zero
  guard AXValueGetValue(axValue, .cgPoint, &point) else { return nil }
  return point
}

func sizeAttribute(_ element: AXUIElement, _ attribute: CFString) -> CGSize? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
      let rawValue = value,
      CFGetTypeID(rawValue) == AXValueGetTypeID() else {
    return nil
  }
  let axValue = rawValue as! AXValue
  guard AXValueGetType(axValue) == .cgSize else { return nil }
  var size = CGSize.zero
  guard AXValueGetValue(axValue, .cgSize, &size) else { return nil }
  return size
}

var rootValues: CFTypeRef?
let rootsResult = AXUIElementCopyAttributeValue(
  application, kAXWindowsAttribute as CFString, &rootValues
)
let roots = rootValues as? [AXUIElement] ?? []
guard rootsResult == .success, !roots.isEmpty else {
  fail("exact Rion launcher AXWindow unavailable; pid=" + String(targetPid)
    + "; AXError=" + String(rootsResult.rawValue)
    + "; trusted=" + String(AXIsProcessTrusted())
    + "; active=" + String(targetApplication.isActive)
    + "; terminated=" + String(targetApplication.isTerminated)
    + "; rootCount=" + String(roots.count))
}
let launcherRoots = roots.filter { element in
  stringAttribute(element, kAXRoleAttribute as CFString) == (kAXWindowRole as String)
    && !(stringAttribute(element, kAXIdentifierAttribute as CFString)?
      .hasPrefix(appKitWindowPrefix) ?? false)
}
guard launcherRoots.count == 1 else {
  fail("exact Rion launcher AXWindow count was " + String(launcherRoots.count))
}
func focusedMatches() -> [AXUIElement] {
  var queue = launcherRoots
  var cursor = 0
  var matches: [AXUIElement] = []
  while cursor < queue.count {
    guard queue.count <= 4096 else {
      fail("exact Rion accessibility tree exceeded its bounded search")
    }
    let element = queue[cursor]
    cursor += 1
    var ownerPid: pid_t = 0
    guard AXUIElementGetPid(element, &ownerPid) == .success, ownerPid == targetPid else {
      fail("accessibility control escaped the exact Rion process")
    }
    var actionValues: CFArray?
    let elementRole = stringAttribute(element, kAXRoleAttribute as CFString)
    let physicalRole = expectedRole.isEmpty
      ? (kAXMenuItemRole as String)
      : expectedRole
    if (useAccessibilityAction || elementRole == physicalRole),
        AXUIElementCopyActionNames(element, &actionValues) == .success,
        let actions = actionValues as? [String],
        actions.contains(kAXPressAction as String),
        boolAttribute(element, kAXFocusedAttribute as CFString) {
      let labels = [
        stringAttribute(element, kAXTitleAttribute as CFString),
        stringAttribute(element, kAXDescriptionAttribute as CFString),
        stringAttribute(element, kAXValueAttribute as CFString),
        stringAttribute(element, kAXHelpAttribute as CFString)
      ].compactMap { $0 }
      let normalizedExpectedLabel = normalizedLabel(expectedLabel)
      if labels.contains(where: {
        let candidate = normalizedLabel($0)
        return candidate == normalizedExpectedLabel
          || candidate.hasPrefix(normalizedExpectedLabel + " ")
      }) {
        if !matches.contains(where: { CFEqual($0, element) }) {
          matches.append(element)
        }
      }
    }
    queue.append(contentsOf: elementArrayAttribute(
      element,
      kAXChildrenAttribute as CFString
    ))
  }
  return matches
}
// Chromium publishes a DOM focus change to its accessibility tree
// asynchronously, so the exact control may appear focused a little later.
var matches = focusedMatches()
let focusDeadline = Date(timeIntervalSinceNow: 5)
while matches.isEmpty && Date() < focusDeadline {
  usleep(50_000)
  matches = focusedMatches()
}
guard matches.count == 1 else {
  fail("exact Rion focused AXPress control count was " + String(matches.count))
}
guard AXUIElementPerformAction(
  launcherRoots[0],
  kAXRaiseAction as CFString
) == .success else {
  fail("exact Rion launcher AXWindow rejected AXRaise")
}
RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
if useAccessibilityAction {
  guard AXUIElementPerformAction(
    matches[0],
    kAXPressAction as CFString
  ) == .success else {
    fail("exact Rion visible control rejected AXPress")
  }
} else {
  guard stringAttribute(
    matches[0],
    kAXRoleAttribute as CFString
  ) == (expectedRole.isEmpty ? (kAXMenuItemRole as String) : expectedRole) else {
    fail("exact Rion destination has an unexpected accessibility role")
  }
  guard let position = pointAttribute(matches[0], kAXPositionAttribute as CFString),
      let size = sizeAttribute(matches[0], kAXSizeAttribute as CFString),
      size.width > 0, size.height > 0 else {
    fail("exact Rion visible control has invalid accessibility geometry")
  }
  let clickPoint = CGPoint(
    x: position.x + size.width / 2,
    y: position.y + size.height / 2
  )
  if !targetApplication.isActive {
    guard targetApplication.activate(options: []) else {
      fail("exact Rion application rejected physical-click activation")
    }
    let activationDeadline = Date(timeIntervalSinceNow: 2)
    while !targetApplication.isActive && Date() < activationDeadline {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
  }
  guard targetApplication.isActive else {
    let foreground = NSWorkspace.shared.frontmostApplication
    let activationEvidence: [String: Any] = [
      "targetPid": Int(targetPid),
      "targetActive": targetApplication.isActive,
      "targetHidden": targetApplication.isHidden,
      "targetTerminated": targetApplication.isTerminated,
      "targetFinishedLaunching": targetApplication.isFinishedLaunching,
      "targetActivationPolicy": targetApplication.activationPolicy.rawValue,
      "foregroundPid": Int(foreground?.processIdentifier ?? 0)
    ]
    let evidenceData = try! JSONSerialization.data(withJSONObject: activationEvidence, options: [.sortedKeys])
    let evidence = String(data: evidenceData, encoding: .utf8)!
    // A rejected external activation is a test failure, not a Swift crash.
    // Keep stderr and a nonzero exit without spawning a crash-report dialog.
    let message = "exact Rion application did not become active for the physical click: " + evidence
    FileHandle.standardError.write(Data(message.utf8))
    FileHandle.standardError.write(Data([10]))
    exit(1)
  }
  for eventType in [
    CGEventType.mouseMoved,
    CGEventType.leftMouseDown,
    CGEventType.leftMouseUp
  ] {
    guard let event = CGEvent(
      mouseEventSource: nil,
      mouseType: eventType,
      mouseCursorPosition: clickPoint,
      mouseButton: .left
    ) else {
      fail("exact Rion visible control mouse event is unavailable")
    }
    // This action is an ordinary click. A nil event source can inherit flags
    // from an earlier synthetic shortcut and turn Show into row selection.
    event.flags = []
    event.setIntegerValueField(.mouseEventClickState, value: 1)
    event.post(tap: .cghidEventTap)
    usleep(50_000)
  }
}
RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
