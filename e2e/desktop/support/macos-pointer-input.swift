import AppKit
import CoreGraphics
import Foundation

// Real HID events for one named gesture per process. Sleeps pace the input only;
// every caller requires separate native, Core or renderer evidence of its effect.

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let gesture = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
let values = CommandLine.arguments.dropFirst(2).map { argument -> Double in
  guard let value = Double(argument), value.isFinite else {
    fail("native pointer input \(gesture) received an invalid number")
  }
  return value
}
let source: CGEventSource = {
  guard let source = CGEventSource(stateID: .hidSystemState) else {
    fail("system pointer source unavailable")
  }
  return source
}()

func requireValues(_ count: Int) {
  guard values.count == count else {
    fail("native pointer input \(gesture) requires \(count) numbers")
  }
}

func post(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton = .left,
          flags: CGEventFlags? = nil) {
  let event = CGEvent(mouseEventSource: source, mouseType: type,
                      mouseCursorPosition: point, mouseButton: button)
  if let flags { event?.flags = flags }
  event?.post(tap: .cghidEventTap)
}

func postEscape(pause: useconds_t) {
  guard let down = CGEvent(keyboardEventSource: source, virtualKey: 53, keyDown: true),
        let up = CGEvent(keyboardEventSource: source, virtualKey: 53, keyDown: false) else {
    fail("native Escape CGEvent unavailable")
  }
  down.post(tap: .cghidEventTap)
  usleep(pause)
  up.post(tap: .cghidEventTap)
}

func interpolated(_ start: CGPoint, _ end: CGPoint, _ progress: Double) -> CGPoint {
  CGPoint(x: start.x + (end.x - start.x) * progress, y: start.y + (end.y - start.y) * progress)
}

/// Moves with the relative deltas that edge-reveal and hover tracking observe.
struct RelativePointer {
  var previous: CGPoint

  init() {
    guard let location = CGEvent(source: nil)?.location else {
      fail("system pointer readback unavailable")
    }
    previous = location
  }

  mutating func move(to point: CGPoint) {
    guard let event = CGEvent(mouseEventSource: source, mouseType: .mouseMoved,
                              mouseCursorPosition: point, mouseButton: .left) else {
      fail("system pointer move unavailable")
    }
    event.flags = []
    event.setIntegerValueField(.mouseEventDeltaX, value: Int64(point.x - previous.x))
    event.setIntegerValueField(.mouseEventDeltaY, value: Int64(point.y - previous.y))
    event.post(tap: .cghidEventTap)
    previous = point
  }
}

switch gesture {
case "left-click", "right-click":
  requireValues(2)
  let point = CGPoint(x: values[0], y: values[1])
  let right = gesture == "right-click"
  let button: CGMouseButton = right ? .right : .left
  post(.mouseMoved, point, button)
  usleep(50_000)
  post(right ? .rightMouseDown : .leftMouseDown, point, button)
  post(right ? .rightMouseUp : .leftMouseUp, point, button)
  usleep(100_000)

case "tab-click", "tab-shift-click", "tab-close-click":
  requireValues(2)
  let point = CGPoint(x: values[0], y: values[1])
  let flags: CGEventFlags = gesture == "tab-shift-click" ? [.maskShift] : []
  let revealCloseSlot = gesture == "tab-close-click"
  if revealCloseSlot {
    post(.mouseMoved, CGPoint(x: point.x - 40, y: point.y), flags: flags)
    usleep(50_000)
  }
  post(.mouseMoved, point, flags: flags)
  usleep(revealCloseSlot ? 250_000 : 50_000)
  post(.leftMouseDown, point, flags: flags)
  post(.leftMouseUp, point, flags: flags)
  usleep(100_000)

case "context-click":
  requireValues(2)
  let point = CGPoint(x: values[0], y: values[1])
  post(.mouseMoved, point, .right)
  post(.rightMouseDown, point, .right)
  usleep(25_000)
  post(.rightMouseUp, point, .right)

case "glide":
  requireValues(2)
  let point = CGPoint(x: values[0], y: values[1])
  var pointer = RelativePointer()
  let start = pointer.previous
  for step in 1...12 {
    pointer.move(to: interpolated(start, point, Double(step) / 12.0))
    usleep(40_000)
  }
  usleep(100_000)
  guard let settled = CGEvent(source: nil)?.location,
        abs(settled.x - point.x) <= 2, abs(settled.y - point.y) <= 2 else {
    fail("system pointer missed the exact AppKit content target")
  }

case "reveal-edge":
  requireValues(3)
  let start = CGPoint(x: values[0], y: values[1])
  let edge = CGPoint(x: values[0], y: values[2])
  var pointer = RelativePointer()
  pointer.move(to: start)
  usleep(100_000)
  for step in 1...12 {
    pointer.move(to: interpolated(start, edge, Double(step) / 12.0))
    usleep(40_000)
  }
  for _ in 1...3 {
    pointer.move(to: CGPoint(x: edge.x, y: edge.y - 1))
    usleep(200_000)
  }
  guard let settled = CGEvent(source: nil)?.location else {
    fail("system pointer readback unavailable")
  }
  print("\(settled.x),\(settled.y)")

case "tab-reorder":
  requireValues(4)
  let start = CGPoint(x: values[0], y: values[1])
  let end = CGPoint(x: values[2], y: values[3])
  post(.mouseMoved, start)
  post(.leftMouseDown, start)
  for step in 1...12 {
    post(.leftMouseDragged, interpolated(start, end, Double(step) / 12.0))
    usleep(25_000)
  }
  post(.leftMouseUp, end)

case "tab-drag-start", "tab-drag-move", "tab-drag-end", "tab-drag-cancel":
  requireValues(4)
  let from = CGPoint(x: values[0], y: values[1])
  let to = CGPoint(x: values[2], y: values[3])
  if gesture == "tab-drag-start" {
    post(.mouseMoved, from)
    post(.leftMouseDown, from)
  }
  for step in 1...16 {
    post(.leftMouseDragged, interpolated(from, to, Double(step) / 16.0))
    usleep(25_000)
  }
  if gesture == "tab-drag-cancel" { postEscape(pause: 0) }
  if gesture == "tab-drag-end" || gesture == "tab-drag-cancel" { post(.leftMouseUp, to) }

case "escape":
  requireValues(1)
  guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid_t(values[0]) else {
    fail("exact Rion process lost foreground before native Escape")
  }
  postEscape(pause: 20_000)

default:
  fail("unknown native pointer input \(gesture)")
}
