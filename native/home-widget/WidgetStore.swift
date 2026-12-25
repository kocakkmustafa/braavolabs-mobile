import Foundation

/// The one thing that leaves the app for the home screen: how many approvals wait, and when that was read.
/// No title, no id, no name, no account.
struct WidgetCount: Equatable {
    let pending: Int
    let readAt: Date

    /// An older number is not shown any more. The widget then asks to open the app.
    static let shownFor: TimeInterval = 30 * 60

    func isShown(at now: Date) -> Bool {
        // A clock that was set back makes the time of the reading worthless.
        readAt <= now.addingTimeInterval(60) && now < readAt.addingTimeInterval(Self.shownFor)
    }
}

enum WidgetStore {
    static let kind = "BraavoWaitingApprovals"
    private static let key = "waiting"
    private static var box: UserDefaults? { UserDefaults(suiteName: "__WIDGET_GROUP__") }

    static func load() -> WidgetCount? {
        guard let raw = box?.dictionary(forKey: key), let pending = raw["pending"] as? Int, pending >= 0,
              let readAt = raw["readAt"] as? Date else { return nil }
        return WidgetCount(pending: pending, readAt: readAt)
    }

    /// False when the shared box is missing, for example in a build without the group.
    static func save(_ count: WidgetCount) -> Bool {
        guard let box else { return false }
        box.set(["pending": count.pending, "readAt": count.readAt] as [String: Any], forKey: key)
        return load()?.pending == count.pending
    }

    static func clear() {
        box?.removeObject(forKey: key)
    }
}
