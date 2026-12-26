// Synthetic host test of the real LockBridge.swift: which count may stand on the lock screen, and when the system hears the
// end of a push. lib/swiftHost.test.ts builds it on a Mac with the stand-ins of home-widget-host and lock-status-host.
import ActivityKit
import Foundation
import UIKit

@main
struct CheckLockStatus {
    static let app = UIApplication.shared
    static let bridge = LockBridge()
    static var shown: LockStatus.ContentState? { Activity<LockStatus>.activities.first?.content.state }

    static func wait(_ what: () -> Bool) {
        let end = Date().addingTimeInterval(5)
        while !what() { precondition(Date() < end); RunLoop.main.run(until: Date().addingTimeInterval(0.005)) }
    }
    static func turn(_ seconds: TimeInterval = 0.03) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
    static func publish(_ active: Double, _ pending: Double, start: Bool = false) -> Bool {
        var answer: Bool?
        bridge.publishChecked(active, pending: pending, activeLabel: "Running", pendingLabel: "Waiting", start: start) { answer = $0[0] as? Bool }
        wait { answer != nil }
        return answer!
    }
    /// A ticket, "" when there is nothing to refresh, nil when the app is in front.
    static func begin() -> String? {
        var answer: [Any] = []
        bridge.beginRefreshV1 { answer = $0 }
        return answer[0] as? String
    }
    static func refresh(_ ticket: String, _ active: Double, _ pending: Double) -> () -> Any? {
        var answer: Any?
        bridge.refreshV1(ticket, active: active, pending: pending) { answer = $0[0] }
        return { answer }
    }
    static func refreshed(_ ticket: String, _ active: Double, _ pending: Double) -> Any {
        let answer = refresh(ticket, active, pending)
        wait { answer() != nil }
        return answer()!
    }

    static func main() {
        // Only the app in front, only when the person asked for it, only whole numbers.
        precondition(!publish(1, 2) && shown == nil)
        precondition(!publish(1, -1, start: true) && !publish(1.5, 1, start: true) && !publish(0, 0, start: true) && shown == nil)
        app.applicationState = .background
        precondition(!publish(1, 2, start: true) && shown == nil)
        app.applicationState = .active
        Phone.allowed = false
        precondition(!publish(1, 2, start: true) && shown == nil)
        Phone.allowed = true
        precondition(publish(1, 2, start: true) && shown?.pending == 2)
        precondition(publish(1, 3) && shown?.pending == 3 && Phone.shown.count == 1)

        // A refresh belongs to the background; it renews also a display that went stale, with the labels it had.
        precondition(begin() == nil)
        app.applicationState = .background
        Activity<LockStatus>.activities[0].activityState = .stale
        let first = begin()!
        precondition(!first.isEmpty && begin() == "" && app.open.count == 1) // one at a time
        precondition(refreshed(first, 0, 5) as? Bool == true)
        precondition(shown == .init(active: 0, pending: 5, activeLabel: "Running", pendingLabel: "Waiting") && app.open.isEmpty)
        precondition(refreshed(first, 0, 6) as? Bool == false && shown?.pending == 5) // a ticket counts once

        // Nothing waits any more, or a strange number: the display goes.
        precondition(refreshed(begin()!, 0, 0) as? Bool == false)
        wait { shown == nil && app.open.isEmpty }
        precondition(begin() == "")

        // A sign-out while the system is still busy with an update: the old number does not stay.
        func show(_ count: Double) {
            app.applicationState = .active
            precondition(publish(0, count, start: true))
            app.applicationState = .background
        }
        show(4)
        let late = begin()!
        Phone.slow = true
        let answer = refresh(late, 0, 7)
        turn()
        bridge.clear()
        Phone.slow = false
        wait { answer() != nil }
        precondition(answer() as? Bool == false)
        wait { shown == nil && app.open.isEmpty }

        // The system takes its time back: nothing was read, so the number stays and turns stale by itself. The read that
        // comes too late does not change it, and the next one does.
        show(4)
        let taken = begin()!
        app.open.values.forEach { $0() }
        precondition(refreshed(taken, 0, 8) is NSNull && shown?.pending == 4 && app.open.isEmpty)
        // The same while the system is busy with the update.
        let busy = begin()!
        Phone.slow = true
        let held = refresh(busy, 0, 5)
        turn()
        app.open.values.forEach { $0() }
        Phone.slow = false
        wait { held() != nil }
        precondition(held() is NSNull && shown?.pending == 5 && app.open.isEmpty)
        // A sign-out after that still takes it away.
        bridge.clear()
        wait { shown == nil }

        // The system gives no time at all: also no reason to end it.
        show(4)
        app.givesTime = false
        precondition(begin() == nil && shown?.pending == 4)
        app.givesTime = true

        // Numbers of the open app that arrive while it is leaving: not shown, and what is shown stays.
        for phase in [UIApplication.State.inactive, .background] {
            app.applicationState = phase
            var answer: Any?
            bridge.publishChecked(0, pending: 9, activeLabel: "Running", pendingLabel: "Waiting", start: false) { answer = $0[0] }
            wait { answer != nil }
            precondition(answer is NSNull && shown?.pending == 4)
        }
        // Not allowed any more, or nothing to show: that ends it from there too.
        precondition(!publish(0, 0) && shown == nil)
        show(4)
        Phone.allowed = false
        precondition(!publish(0, 5) && shown == nil)
        Phone.allowed = true

        // The app came back to the front during a refresh: the app publishes itself.
        show(4)
        let front = begin()!
        app.applicationState = .active
        precondition(refreshed(front, 0, 8) is NSNull && shown?.pending == 4 && app.open.isEmpty)
        app.applicationState = .background

        // The system hears the end of a push once, after the refresh it caused.
        var told = 0, woken = 0
        let done: (UIBackgroundFetchResult) -> Void = { _ in told += 1 }
        LockBridge.pushArrived(done)(.noData)
        precondition(told == 1) // nobody waits for it
        bridge.waitForWakeV1 { _ in woken += 1 }
        LockBridge.pushArrived(done)(.noData)
        precondition(woken == 1 && told == 1)
        let pushed = begin()!
        precondition(told == 1 && refreshed(pushed, 0, 9) as? Bool == true)
        precondition(told == 2 && shown?.pending == 9)

        // Turned off, or a reload of the JavaScript side, with a push open: it ends, and nobody is called later.
        for stop in [{ bridge.clear() }, { bridge.invalidate() }] {
            let before = told
            bridge.waitForWakeV1 { _ in woken += 1 }
            LockBridge.pushArrived(done)(.noData)
            let calls = woken
            bridge.waitForWakeV1 { _ in woken += 1 }
            stop()
            wait { told == before + 1 }
            LockBridge.pushArrived(done)(.noData)
            precondition(told == before + 2 && woken == calls)
        }
        // A reload during a refresh gives the background time back.
        show(4)
        _ = begin()!
        bridge.invalidate()
        wait { app.open.isEmpty }
        precondition(shown?.pending == 4)

        // A refresh that never comes: the system hears the end at the limit, and only once.
        LockBridge.pushLimit = 0.05
        let open = told
        bridge.waitForWakeV1 { _ in }
        LockBridge.pushArrived(done)(.noData)
        wait { told == open + 1 }
        bridge.clear()
        turn()
        precondition(told == open + 1)

        // A push in front goes to the others untouched.
        app.applicationState = .active
        bridge.waitForWakeV1 { _ in woken += 1 }
        let calls = woken, before = told
        LockBridge.pushArrived(done)(.noData)
        precondition(told == before + 1 && woken == calls)
        print("lock status: ok")
    }
}
