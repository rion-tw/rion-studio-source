import ApplicationServices
import Foundation

func stringAttribute(_ element: AXUIElement, _ attribute: String) -> String {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(
    element, attribute as CFString, &value
  ) == .success else { return "" }
  return value as? String ?? ""
}
func elementAttribute(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(
    element, attribute as CFString, &value
  ) == .success else { return nil }
  return (value as! AXUIElement)
}
func childrenSummary(_ element: AXUIElement) -> String {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(
    element, kAXChildrenAttribute as CFString, &value
  ) == .success, let children = value as? [AXUIElement] else { return "" }
  return children.prefix(16).map {
    stringAttribute($0, kAXRoleAttribute) + ":" +
    stringAttribute($0, kAXDescriptionAttribute)
  }.joined(separator: ";")
}
func ancestorWindowIdentifier(_ element: AXUIElement) -> String {
  var current: AXUIElement? = element
  for _ in 0..<64 {
    guard let candidate = current else { return "" }
    if stringAttribute(candidate, kAXRoleAttribute) == "AXWindow" {
      return stringAttribute(candidate, kAXIdentifierAttribute)
    }
    current = elementAttribute(candidate, kAXParentAttribute)
  }
  return ""
}

let coordinates = CommandLine.arguments.dropFirst().compactMap(Float.init)
guard coordinates.count == 2, CommandLine.arguments.count == 3,
      coordinates.allSatisfy(\.isFinite) else {
  FileHandle.standardError.write(Data("divider hit test requires x y\n".utf8))
  exit(1)
}
let systemWide = AXUIElementCreateSystemWide()
var hit: AXUIElement?
let result = AXUIElementCopyElementAtPosition(
  systemWide, coordinates[0], coordinates[1], &hit
)
guard result == .success, let hit else {
  print("0\t\t\t\(result.rawValue)")
  exit(2)
}
var processId: pid_t = 0
AXUIElementGetPid(hit, &processId)
let parent = elementAttribute(hit, kAXParentAttribute)
let grandparent = parent.flatMap { elementAttribute($0, kAXParentAttribute) }
print(
  "\(processId)\t" + stringAttribute(hit, kAXRoleAttribute) + "\t" +
  stringAttribute(hit, kAXDescriptionAttribute) + "\t\(result.rawValue)\t" +
  childrenSummary(hit) + "\t" +
  (parent.map { stringAttribute($0, kAXRoleAttribute) + ":" +
    stringAttribute($0, kAXDescriptionAttribute) } ?? "") + "\t" +
  (grandparent.map { stringAttribute($0, kAXRoleAttribute) + ":" +
    stringAttribute($0, kAXDescriptionAttribute) } ?? "") + "\t" +
  ancestorWindowIdentifier(hit)
)
