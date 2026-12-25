import Foundation

// EK4-05: which answers on a notification still wait for the app. Only names of notifications are
// kept here, never the words. No system part, so scripts/check-session-reply.swift runs it on a Mac.
struct ReplyDesk {
    /// Seconds after which sending does not start any more: the outcome could not be shown in time.
    static let lastStart = 8.0
    private enum Step: Equatable { case waiting(since: Double), taken }
    private var open: [String: Step] = [:]

    /// The person answered. False: this answer is already being handled.
    mutating func arrive(_ id: String, at now: Double) -> Bool {
        guard open[id] == nil else { return false }
        open[id] = .waiting(since: now)
        return true
    }

    /// The app wants to send it. True once, and never after its time was over: nothing is sent later.
    mutating func take(_ id: String, at now: Double) -> Bool {
        guard case .waiting(let since)? = open[id], now - since <= Self.lastStart else { return false }
        open[id] = .taken
        return true
    }

    /// The app is done, or the time is over. True: nobody took it, so the person has to be told that nothing was sent.
    mutating func end(_ id: String) -> Bool {
        guard case .waiting? = open.removeValue(forKey: id) else { return false }
        return true
    }
}
