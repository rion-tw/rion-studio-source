import CoreGraphics
import Foundation

func quantizedResizeMouseDelta(from previous: CGFloat, to target: CGFloat) -> Int64 {
  // Round the endpoints so successive integer deltas retain the whole move.
  return Int64(target.rounded()) - Int64(previous.rounded())
}

/// Every drag position of one move, in order. The last is the exact target.
func resizeDragSamples(from start: CGPoint, to target: CGPoint, rapid: Bool) -> [CGPoint] {
  let fractions = rapid ? [0.25, 0.9, 0.4, 1.0, 0.25] : [1.0 / 6, 2.0 / 6, 3.0 / 6, 4.0 / 6, 5.0 / 6]
  // macOS 27 applies some bottom and left border drags only when the next drag
  // to a different position arrives; waiting, repeating the position and mouse
  // up do not apply them. Arrive within a quarter point first, as a settling
  // finger does: AppKit rounds both positions to the same frame, so deferring
  // either one still leaves the window at the requested size.
  func arrival(_ start: CGFloat, _ target: CGFloat) -> CGFloat {
    target - min(max((target - start) / 12, -0.25), 0.25)
  }
  return fractions.map { fraction in
    CGPoint(x: start.x + (target.x - start.x) * fraction, y: start.y + (target.y - start.y) * fraction)
  } + [CGPoint(x: arrival(start.x, target.x), y: arrival(start.y, target.y)), target]
}

#if !RION_RESIZE_DELTA_TEST
import AppKit
import ApplicationServices

let input = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
let pid = (input["processId"] as! NSNumber).int32Value
func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
  return value
}
let application = AXUIElementCreateApplication(pid)
let identifier = "com.rionstudio.runtime.appkit-window.v1:" + (input["windowId"] as! String)
let windows = attribute(application, "AXWindows") as? [AXUIElement] ?? []
guard let window = windows.first(where: { attribute($0, "AXIdentifier") as? String == identifier }),
      let position = attribute(window, "AXPosition"), let size = attribute(window, "AXSize"),
      let source = CGEventSource(stateID: .hidSystemState) else { fatalError("exact resize host missing") }
var origin = CGPoint.zero; var extent = CGSize.zero
AXValueGetValue(position as! AXValue, .cgPoint, &origin)
AXValueGetValue(size as! AXValue, .cgSize, &extent)
let phase = input["phase"] as! String
var point = CGPoint(x: (input["x"] as? NSNumber)?.doubleValue ?? 0, y: (input["y"] as? NSNumber)?.doubleValue ?? 0)
var previousPoint = CGEvent(source: nil)!.location
let initialPointer = previousPoint
let initialExtent = extent
func postMouse(_ type: CGEventType, _ target: CGPoint) {
  guard let event = CGEvent(mouseEventSource: source, mouseType: type,
                            mouseCursorPosition: target, mouseButton: .left) else {
    fatalError("resize event unavailable")
  }
  event.flags = []
  event.setIntegerValueField(.mouseEventClickState, value: 1)
  event.setIntegerValueField(.mouseEventDeltaX, value: quantizedResizeMouseDelta(from: previousPoint.x, to: target.x))
  event.setIntegerValueField(.mouseEventDeltaY, value: quantizedResizeMouseDelta(from: previousPoint.y, to: target.y))
  event.post(tap: .cghidEventTap)
  previousPoint = target
}
if phase == "start" {
  let edge = input["edge"] as! String
  // The AppKit Workspace overlay owns a native 16-point corner resize grip.
  // Start inside it, away from the rounded outer pixels.
  point = CGPoint(x: origin.x + extent.width - 1, y: origin.y + extent.height - 1)
  if edge == "bottomRight" { point = CGPoint(x: point.x - 7, y: point.y - 7) }
  if edge == "right" { point.y = origin.y + extent.height / 2 }
  if edge == "bottom" { point.x = origin.x + extent.width / 2 }
  if edge == "left" { point = CGPoint(x: origin.x + 1, y: origin.y + extent.height / 2) }
  if edge == "top" { point = CGPoint(x: origin.x + extent.width / 2, y: origin.y + 1) }
  postMouse(.mouseMoved, point)
}
func readFrame() -> (size: CGSize?, failure: String) {
  var currentSize: CFTypeRef?
  var currentPosition: CFTypeRef?
  let sizeError = AXUIElementCopyAttributeValue(window, "AXSize" as CFString, &currentSize)
  let positionError = sizeError == .success
    ? AXUIElementCopyAttributeValue(window, "AXPosition" as CFString, &currentPosition) : .success
  guard sizeError == .success, positionError == .success, let currentSize, let currentPosition else {
    return (nil, "AXSize=\(sizeError.rawValue), AXPosition=\(positionError.rawValue)")
  }
  AXValueGetValue(currentSize as! AXValue, .cgSize, &extent)
  AXValueGetValue(currentPosition as! AXValue, .cgPoint, &origin)
  return (extent, "none")
}
/// AppKit merges drags that queue while it is busy, which would turn the arrival
/// and the target into one deferrable drag. It answers AX only between events,
/// so repeated unchanged replies mean it has taken every drag posted so far.
func awaitTakenDrags() {
  let deadline = Date().addingTimeInterval(10)
  var previous: CGSize?
  var unchanged = 0
  while unchanged < 10 {
    let (size, failure) = readFrame()
    unchanged = size != nil && size == previous ? unchanged + 1 : 0
    previous = size
    if Date() >= deadline { fatalError("resize host did not settle before the final drag: last read failure \(failure)") }
    usleep(10_000)
  }
}
if phase == "move" {
  let rapid = input["rapid"] as? Bool ?? false
  // Keep cursor position and physical deltas in one input stream. Warping
  // before each event can let AppKit consume a reversal without its movement.
  for sample in resizeDragSamples(from: previousPoint, to: point, rapid: rapid).dropLast() {
    postMouse(.leftMouseDragged, sample)
    usleep(rapid ? 8_000 : 30_000)
  }
  awaitTakenDrags()
} else {
  usleep(50_000) // Input pacing only; assertions use native geometry and actual pixels.
}
let type: CGEventType = phase == "start" ? .leftMouseDown : phase == "end" ? .leftMouseUp : .leftMouseDragged
postMouse(type, point)
usleep(100_000)
let expected = input["expected"] as? [String: NSNumber]
let deadline = Date().addingTimeInterval(10)
var frameRead = false
var frameReadFailure = "none"
while true {
  // A frame read is observation only. AX can refuse one read while AppKit is
  // busy with live resize (CI: SIGTRAP after 2.2s); keep observing within the
  // same bound and record the exact error, but never resubmit input.
  let (size, failure) = readFrame()
  if size != nil {
    frameRead = true
    guard let expected else { break }
    if abs(extent.width - expected["x"]!.doubleValue) <= 1 &&
        abs(extent.height - expected["y"]!.doubleValue) <= 1 { break }
  } else {
    frameReadFailure = failure
  }
  if Date() >= deadline {
    guard frameRead, let expected else {
      fatalError("resize acknowledgement frame unavailable: \(frameReadFailure)")
    }
    fatalError("native resize did not reach requested frame: \(expected), actual \(extent), initial \(initialExtent), pointer \(initialPointer) -> \(point), observed pointer \(CGEvent(source: nil)!.location), edge \(input["edge"]!), last read failure \(frameReadFailure)")
  }
  // Observe the submitted physical stream without injecting stationary drags;
  // those events can replace a queued relative movement before AppKit handles it.
  usleep(10_000)
}
let observedPointer = CGEvent(source: nil)!.location
print(String(decoding: try JSONSerialization.data(withJSONObject: ["x": point.x, "y": point.y, "pointerX": observedPointer.x, "pointerY": observedPointer.y, "width": extent.width, "height": extent.height, "windowX":origin.x, "windowY":origin.y]), as: UTF8.self))
#endif
