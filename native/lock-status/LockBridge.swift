import ActivityKit
import Foundation
import UIKit

@objc(BraavoStatus)
final class LockBridge: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private static var tail: Task<Void, Never>?

    @objc func publishChecked(_ active: Double, pending: Double, activeLabel: String, pendingLabel: String, start: Bool, result: @escaping ([Any]) -> Void) {
        guard let runs = Int(exactly: active), let approvals = Int(exactly: pending),
              runs >= 0, approvals >= 0, runs > 0 || approvals > 0 else {
            enqueue(nil, result: result)
            return
        }
        enqueue(.init(active: runs, pending: approvals, activeLabel: activeLabel, pendingLabel: pendingLabel), start: start, result: result)
    }

    // A refresh iOS took the time from. Nothing was read: what is shown stays and turns stale by itself.
    private var lapsed: String?
    private var refresh: (ticket: String, id: String, started: Date)?
    private var tasks: [String: UIBackgroundTaskIdentifier] = [:]
    // The push each refresh answers. One that arrives during a refresh waits for the next one.
    private var pushes: [String: () -> Void] = [:]

    // After its staleDate (45 seconds) an activity is .stale, still on the lock screen, and an update renews it.
    private static func isShown(_ activity: Activity<LockStatus>) -> Bool {
        activity.activityState == .active || activity.activityState == .stale
    }

    // One waiting call at most, on the main queue like everything here.
    private static var waiter: (([Any]) -> Void)?
    private static var finishPush: (() -> Void)?
    static var pushLimit: TimeInterval = 20

    @objc func waitForWakeV1(_ result: @escaping ([Any]) -> Void) { Self.waiter = result }

    /// A push reached the app. Returns the handler to give to the other receivers. While the lock screen is being
    /// refreshed the system's own handler waits for it, at most 20 seconds. Nothing of the push is read.
    static func pushArrived(_ done: @escaping (UIBackgroundFetchResult) -> Void) -> (UIBackgroundFetchResult) -> Void {
        guard UIApplication.shared.applicationState == .background, let call = waiter else { return done }
        waiter = nil
        finishPush?()
        var open = true
        let finish = {
            guard open else { return }
            open = false
            done(.newData)
        }
        finishPush = finish
        DispatchQueue.main.asyncAfter(deadline: .now() + pushLimit, execute: finish)
        call([])
        return { _ in }
    }

    // A reload of the JavaScript side leaves no call behind that nobody answers.
    @objc func invalidate() {
        DispatchQueue.main.async { Self.waiter = nil; Self.endPush(); self.cancelRefreshV1() }
    }

    private static func endPush() {
        finishPush?()
        finishPush = nil
    }

    private func releaseTask(_ ticket: String) {
        pushes.removeValue(forKey: ticket)?()
        if let task = tasks.removeValue(forKey: ticket) {
            UIApplication.shared.endBackgroundTask(task)
        }
    }

    @objc func cancelRefreshV1() {
        guard let current = refresh else { return }
        refresh = nil
        releaseTask(current.ticket)
    }

    @objc func beginRefreshV1(_ result: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .background else { Self.endPush(); result([NSNull()]); return }
        guard refresh == nil,
              ActivityAuthorizationInfo().areActivitiesEnabled,
              let activity = Activity<LockStatus>.activities.first, Self.isShown(activity) else {
            Self.endPush()
            result([""])
            return
        }
        let ticket = UUID().uuidString
        let task = UIApplication.shared.beginBackgroundTask(withName: "LockStatus") { [weak self] in
            if self?.refresh?.ticket == ticket {
                self?.refresh = nil
                self?.lapsed = ticket
            }
            self?.releaseTask(ticket)
        }
        // No time from iOS says nothing about the display.
        guard task != .invalid else { Self.endPush(); result([NSNull()]); return }
        tasks[ticket] = task
        pushes[ticket] = Self.finishPush
        Self.finishPush = nil
        refresh = (ticket, activity.id, Date())
        result([ticket])
    }

    @objc func refreshV1(_ ticket: String, active: Double, pending: Double, result: @escaping ([Any]) -> Void) {
        let previous = Self.tail
        Self.tail = Task { @MainActor in
            await previous?.value
            let late = self.refresh.map { !(0..<15).contains(Date().timeIntervalSince($0.started)) } ?? false
            if self.lapsed == ticket ||
                (self.refresh?.ticket == ticket && (late || UIApplication.shared.applicationState != .background)) {
                if self.refresh?.ticket == ticket { self.cancelRefreshV1() }
                result([NSNull()])
                return
            }
            var confirmed = false
            defer {
                if self.refresh?.ticket == ticket {
                    if confirmed { self.cancelRefreshV1() } else { self.clear() }
                }
                result([self.lapsed == ticket ? NSNull() : confirmed])
            }
            guard let current = self.refresh, current.ticket == ticket,
                  ActivityAuthorizationInfo().areActivitiesEnabled,
                  let activity = Activity<LockStatus>.activities.first(where: { $0.id == current.id }),
                  Self.isShown(activity),
                  let runs = Int(exactly: active), let approvals = Int(exactly: pending),
                  runs >= 0, approvals >= 0, runs > 0 || approvals > 0 else { return }
            let old = activity.content.state
            let state = LockStatus.ContentState(active: runs, pending: approvals,
                activeLabel: old.activeLabel, pendingLabel: old.pendingLabel)
            await activity.update(ActivityContent(state: state, staleDate: current.started.addingTimeInterval(45)))
            confirmed = self.refresh?.ticket == ticket && Self.isShown(activity)
        }
    }

    @objc func clear() {
        let ticket = refresh?.ticket
        refresh = nil
        Self.waiter = nil
        enqueue(nil) { _ in
            if let ticket { self.releaseTask(ticket) }
            Self.endPush()
        }
    }

    // React dispatches this module on the main queue. Serialize ActivityKit awaits
    // so a delayed update cannot overtake a later logout or account switch.
    private func enqueue(_ state: LockStatus.ContentState?, start: Bool = false, result: (([Any]) -> Void)? = nil) {
        let previous = Self.tail
        let deadline = Date().addingTimeInterval(45)
        Self.tail = Task { @MainActor in
            await previous?.value
            var confirmed: Bool? = false
            defer { result?([confirmed ?? NSNull()]) }
            let activities = Activity<LockStatus>.activities
            guard let state, ActivityAuthorizationInfo().areActivitiesEnabled else {
                for activity in activities { await activity.end(nil, dismissalPolicy: .immediate) }
                return
            }
            // The app left the front, or was held up past its time, while the numbers were on their way here. They are not
            // shown, and that is no reason to end what is: it turns stale by itself.
            guard deadline > Date(), UIApplication.shared.applicationState == .active else {
                if activities.contains(where: Self.isShown) { confirmed = nil }
                return
            }
            let content = ActivityContent(state: state, staleDate: deadline)
            if let first = activities.first {
                await first.update(content)
                confirmed = Self.isShown(first)
                for extra in activities.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
            } else if start {
                let activity = try? Activity.request(attributes: LockStatus(), content: content, pushType: nil)
                confirmed = activity?.activityState == .active
            }
        }
    }
}
