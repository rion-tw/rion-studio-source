import CoreGraphics
import Foundation

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let coordinates = CommandLine.arguments.dropFirst().compactMap(Double.init)
guard coordinates.count == 4, CommandLine.arguments.count == 5,
      coordinates.allSatisfy(\.isFinite) else {
  fail("native divider drag requires startX startY endX endY")
}
guard let source = CGEventSource(stateID: .hidSystemState),
      let initial = CGEvent(source: nil)?.location else {
  fail("system pointer source unavailable")
}
let start = CGPoint(x: coordinates[0], y: coordinates[1])
let end = CGPoint(x: coordinates[2], y: coordinates[3])
guard let release = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp,
                            mouseCursorPosition: end, mouseButton: .left) else {
  fail("system pointer release unavailable")
}
release.flags = []
release.setIntegerValueField(.mouseEventClickState, value: 1)
var previous = initial
func post(_ type: CGEventType, _ point: CGPoint) throws {
  guard let event = CGEvent(mouseEventSource: source, mouseType: type,
                            mouseCursorPosition: point, mouseButton: .left) else {
    throw NSError(domain: "NativeDividerInput", code: 1)
  }
  event.flags = []
  event.setIntegerValueField(.mouseEventClickState, value: 1)
  event.setIntegerValueField(.mouseEventDeltaX, value: Int64((point.x - previous.x).rounded()))
  event.setIntegerValueField(.mouseEventDeltaY, value: Int64((point.y - previous.y).rounded()))
  event.post(tap: .cghidEventTap)
  previous = point
}
func drag() throws {
  try post(.mouseMoved, start)
  usleep(100_000)
  try post(.leftMouseDown, start)
  defer {
    // EOF also releases on a failed assertion or disconnected parent.
    release.post(tap: .cghidEventTap)
    usleep(100_000) // Input pacing; E2E separately requires native/Core terminal evidence.
  }
  usleep(150_000)
  for fraction in [0.5, 1.0, 1.0] {
    try post(.leftMouseDragged, CGPoint(x: start.x + (end.x - start.x) * fraction,
                                      y: start.y + (end.y - start.y) * fraction))
    usleep(200_000)
  }
  guard let point = CGEvent(source: nil)?.location,
        abs(point.x - end.x) <= 2, abs(point.y - end.y) <= 2 else {
    throw NSError(domain: "NativeDividerInput", code: 2)
  }
  print("HELD")
  fflush(stdout)
  _ = readLine()
}
do {
  try drag()
} catch {
  fail("native divider drag failed: \(error)")
}
