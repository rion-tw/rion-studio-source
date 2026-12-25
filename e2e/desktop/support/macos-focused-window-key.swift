import AppKit

// One real HID key press for the application that is already in front.

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let keys: [String: (code: CGKeyCode, flags: CGEventFlags)] = [
  "closeWindow": (13, .maskCommand),
  "escape": (53, [])
]
guard CommandLine.arguments.count == 3, let processId = pid_t(CommandLine.arguments[1]),
      let key = keys[CommandLine.arguments[2]] else { fail("invalid focused window key input") }
// The caller has activated the app; macOS reports the front app a little later.
let activationDeadline = Date(timeIntervalSinceNow: 2)
while NSWorkspace.shared.frontmostApplication?.processIdentifier != processId && Date() < activationDeadline {
  RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
}
guard NSWorkspace.shared.frontmostApplication?.processIdentifier == processId else {
  fail("The app is not in front")
}
guard let source = CGEventSource(stateID: .hidSystemState) else { fail("system key source unavailable") }
for down in [true, false] {
  guard let event = CGEvent(keyboardEventSource: source, virtualKey: key.code, keyDown: down) else {
    fail("native key CGEvent unavailable")
  }
  event.flags = key.flags
  event.post(tap: .cghidEventTap)
  usleep(20_000)
}
