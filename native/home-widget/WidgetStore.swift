import Foundation

/// How many approvals wait, and when that was read.
struct WidgetCount: Equatable {
    let pending: Int
    let readAt: Date
}

/// Why there is no number, or what happened after it. One word of this list, never a text of the app or the server.
enum WidgetWhy: String, CaseIterable {
    case never, off, signedOut, noCompany, refused, old, offline
}

/// The one thing that leaves the app for the home screen. No title, no id, no name, no account.
struct WidgetNote: Equatable {
    var count: WidgetCount?
    var why: WidgetWhy?
    /// When the last reading had no connection. That too is news for a while only.
    var offlineAt: Date?

    /// What may be shown at this moment: a number that is not too old, or the words for having none.
    func shown(at now: Date) -> WidgetNote {
        let offline = why == .offline && offlineAt.map { Self.isRecent($0, at: now) } == true
        if let count, Self.isRecent(count.readAt, at: now) { return WidgetNote(count: count, why: offline ? .offline : nil) }
        if offline { return WidgetNote(count: nil, why: .offline) }
        return WidgetNote(count: nil, why: count != nil || why == .offline ? .old : why ?? .never)
    }

    /// The moments at which `shown` changes by itself.
    func changes(after now: Date) -> [Date] {
        [count?.readAt, offlineAt].compactMap { $0?.addingTimeInterval(Self.shownFor) }.filter { $0 > now }.sorted()
    }

    /// An older number is not shown any more.
    static let shownFor: TimeInterval = 30 * 60

    private static func isRecent(_ then: Date, at now: Date) -> Bool {
        // A clock that was set back makes the time of the reading worthless.
        then <= now.addingTimeInterval(60) && now < then.addingTimeInterval(shownFor)
    }
}

enum WidgetStore {
    static let kind = "BraavoWaitingApprovals"
    private static let key = "waiting"
    private static let languageKey = "language"
    private static let group = "__WIDGET_GROUP__"
    private static var box: UserDefaults? {
        // Without the group in the signature the defaults still answer, but only to the app itself.
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) != nil else { return nil }
        return UserDefaults(suiteName: group)
    }

    /// The language chosen in the app; nil follows the phone.
    static var language: String? {
        get { box?.string(forKey: languageKey) }
        set { box?.set(newValue, forKey: languageKey) }
    }

    /// That language with the phone's own region and clock (24 hours or not).
    static func locale(_ language: String, on phone: Locale) -> Locale {
        var parts = Locale.Components(locale: phone)
        parts.languageComponents = Locale.Language.Components(identifier: language)
        parts.region = phone.region
        return Locale(components: parts)
    }

    static func load() -> WidgetNote { read(box?.dictionary(forKey: key)) }

    static func read(_ raw: [String: Any]?) -> WidgetNote {
        let why = (raw?["why"] as? String).flatMap(WidgetWhy.init(rawValue:))
        guard let pending = raw?["pending"] as? Int, pending >= 0, let readAt = raw?["readAt"] as? Date else {
            return WidgetNote(count: nil, why: why, offlineAt: raw?["offlineAt"] as? Date)
        }
        return WidgetNote(count: WidgetCount(pending: pending, readAt: readAt), why: why, offlineAt: raw?["offlineAt"] as? Date)
    }

    static func raw(_ note: WidgetNote) -> [String: Any] {
        var raw: [String: Any] = [:]
        if let count = note.count { raw["pending"] = count.pending; raw["readAt"] = count.readAt }
        if let why = note.why { raw["why"] = why.rawValue }
        if let offlineAt = note.offlineAt { raw["offlineAt"] = offlineAt }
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
