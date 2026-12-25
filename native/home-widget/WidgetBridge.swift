import Foundation
import UIKit
import WidgetKit

/// Everything here runs on the main queue.
@objc(BraavoHomeWidget)
final class WidgetBridge: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }

    private var tasks: [String: UIBackgroundTaskIdentifier] = [:]
    // The push each reading answers.
    private var pushes: [String: () -> Void] = [:]
    // One waiting call at most.
    private static var waiter: (([Any]) -> Void)?
    private static var finishPush: (() -> Void)?
    static var pushLimit: TimeInterval = 20

    @objc func waitForWakeV1(_ result: @escaping ([Any]) -> Void) { Self.waiter = result }

    /// A push reached the app. Returns the handler to give to the other receivers. The system hears the end when the
    /// others and the reading for the widget are through, at most after 20 seconds. Nothing of the push is read.
    static func pushArrived(_ done: @escaping (UIBackgroundFetchResult) -> Void) -> (UIBackgroundFetchResult) -> Void {
        guard UIApplication.shared.applicationState == .background, let call = waiter else { return done }
        waiter = nil
        finishPush?()
        var others = false, own = false, told = false
        let look = {
            guard others, own, !told else { return }
            told = true
            done(.newData)
        }
        finishPush = { own = true; look() }
        DispatchQueue.main.asyncAfter(deadline: .now() + pushLimit) { others = true; own = true; look() }
        call([])
        return { _ in DispatchQueue.main.async { others = true; look() } }
    }

    private static func endPush() {
        finishPush?()
        finishPush = nil
    }

    // A reload of the JavaScript side leaves no call and no background time behind.
    @objc func invalidate() {
        DispatchQueue.main.async { Self.waiter = nil; self.endAll() }
    }

    private func endAll() {
        for ticket in Array(tasks.keys) { release(ticket) }
        Self.endPush()
    }

    private func release(_ ticket: String) {
        pushes.removeValue(forKey: ticket)?()
        if let task = tasks.removeValue(forKey: ticket) { UIApplication.shared.endBackgroundTask(task) }
    }

    /// Time for one reading, also after the app has left the front. "" when the system gives none.
    @objc func beginV1(_ result: @escaping ([Any]) -> Void) {
        let ticket = UUID().uuidString
        let task = UIApplication.shared.beginBackgroundTask(withName: "HomeWidget") { [weak self] in self?.release(ticket) }
        guard task != .invalid else { Self.endPush(); result([""]); return }
        tasks[ticket] = task
        pushes[ticket] = Self.finishPush
        Self.finishPush = nil
        result([ticket])
    }

    @objc func publishV1(_ ticket: String, pending: Double, result: @escaping ([Any]) -> Void) {
        // `clearV1` ends every ticket: a number that was on its way does not come after it.
        guard tasks[ticket] != nil, let count = Int(exactly: pending), count >= 0,
              WidgetStore.save(WidgetNote(count: WidgetCount(pending: count, readAt: Date()), why: nil)) else { result([false]); return }
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
        result([true])
    }

    /// The reading of this ticket had no connection. The number stays with its time; the widget says so.
    @objc func offlineV1(_ ticket: String) {
        guard tasks[ticket] != nil else { return }
        var note = WidgetStore.load()
        note.why = .offline
        note.offlineAt = Date()
        _ = WidgetStore.save(note)
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
    }

    /// The language chosen in the app: a language tag, nothing about the account.
    @objc func languageV1(_ tag: String) {
        guard WidgetStore.language != tag else { return }
        WidgetStore.language = tag
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
    }

    @objc func endV1(_ ticket: String) { release(ticket) }

    /// `why` is one word of `WidgetWhy`; anything else counts as "never".
    @objc func clearV1(_ why: String) {
        Self.waiter = nil
        WidgetStore.clear(WidgetWhy(rawValue: why) ?? .never)
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
        endAll()
    }
}
