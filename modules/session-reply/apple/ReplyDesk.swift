import Foundation

// EK4-05: which answers on a notification still wait for the app. Only names of notifications are
// kept here, never the words. No system part, so scripts/check-session-reply.swift runs it on a Mac.
struct ReplyDesk {
    private enum Step { case waiting, taken }
    private var open: [String: Step] = [:]

    /// The person answered. False: this answer is already being handled.
    mutating func arrive(_ id: String) -> Bool {
        guard open[id] == nil else { return false }
        open[id] = .waiting
        return true
    }

    /// The app wants to send it. True once, and never after its time was over: nothing is sent later.
    mutating func take(_ id: String) -> Bool {
        guard open[id] == .waiting else { return false }
        open[id] = .taken
        return true
    }

    /// The app is done, or the time is over. True: nobody took it, so the person has to be told that nothing was sent.
    mutating func end(_ id: String) -> Bool { open.removeValue(forKey: id) == .waiting }
}
