import Foundation

/// How many approvals wait, and when that was read.
struct WidgetCount: Equatable {
    let pending: Int
    let readAt: Date

    /// An older number is not shown any more.
    static let shownFor: TimeInterval = 30 * 60

    func isShown(at now: Date) -> Bool {
        // A clock that was set back makes the time of the reading worthless.
        readAt <= now.addingTimeInterval(60) && now < readAt.addingTimeInterval(Self.shownFor)
    }
}

/// Why there is no number, or what happened after it. One word of this list, never a text of the app or the server.
enum WidgetWhy: String, CaseIterable {
    case never, off, signedOut, noCompany, refused, old, offline
}

/// The one thing that leaves the app for the home screen. No title, no id, no name, no account.
struct WidgetNote: Equatable {
    var count: WidgetCount?
    var why: WidgetWhy?

    /// What may be shown at this moment: a number that is not too old, or the words for having none.
    func shown(at now: Date) -> WidgetNote {
        guard let count else { return WidgetNote(count: nil, why: why ?? .never) }
        if count.isShown(at: now) { return WidgetNote(count: count, why: why == .offline ? .offline : nil) }
        return WidgetNote(count: nil, why: why == .offline ? .offline : .old)
    }
}

enum WidgetStore {
    static let kind = "BraavoWaitingApprovals"
    private static let key = "waiting"
    private static var box: UserDefaults? { UserDefaults(suiteName: "__WIDGET_GROUP__") }

    static func load() -> WidgetNote { read(box?.dictionary(forKey: key)) }

    static func read(_ raw: [String: Any]?) -> WidgetNote {
        let why = (raw?["why"] as? String).flatMap(WidgetWhy.init(rawValue:))
        guard let pending = raw?["pending"] as? Int, pending >= 0, let readAt = raw?["readAt"] as? Date else {
            return WidgetNote(count: nil, why: why)
        }
        return WidgetNote(count: WidgetCount(pending: pending, readAt: readAt), why: why)
    }

    static func raw(_ note: WidgetNote) -> [String: Any] {
        var raw: [String: Any] = [:]
        if let count = note.count { raw["pending"] = count.pending; raw["readAt"] = count.readAt }
        if let why = note.why { raw["why"] = why.rawValue }
        return raw
    }

    /// False when the shared box is missing, for example in a build without the group.
    static func save(_ note: WidgetNote) -> Bool {
        guard let box else { return false }
        box.set(raw(note), forKey: key)
        return load().count?.pending == note.count?.pending
    }

    /// Takes the number away and leaves only the word why.
    static func clear(_ why: WidgetWhy) {
        box?.set(raw(WidgetNote(count: nil, why: why)), forKey: key)
    }
}
