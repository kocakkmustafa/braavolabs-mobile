// See UIKit.swift.
public final class WidgetCenter {
    public static let shared = WidgetCenter()
    public private(set) var reloads = 0
    public func reloadTimelines(ofKind: String) { reloads += 1 }
}
