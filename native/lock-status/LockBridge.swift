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

    private var refresh: (ticket: String, id: String, started: Date)?
    private var tasks: [String: UIBackgroundTaskIdentifier] = [:]

    // One waiting call at most, on the main queue like everything here.
    private static var waiter: (([Any]) -> Void)?
    private static var finishPush: (() -> Void)?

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
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: finish)
        call([])
        return { _ in }
    }

    private func releaseTask(_ ticket: String) {
        Self.finishPush?()
        Self.finishPush = nil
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
        guard UIApplication.shared.applicationState == .background else { result([NSNull()]); return }
        guard refresh == nil,
              ActivityAuthorizationInfo().areActivitiesEnabled,
              let activity = Activity<LockStatus>.activities.first, activity.activityState == .active else {
            result([""])
            return
        }
        let ticket = UUID().uuidString
        let task = UIApplication.shared.beginBackgroundTask(withName: "LockStatus") { [weak self] in
            if self?.refresh?.ticket == ticket { self?.clear() }
            self?.releaseTask(ticket)
        }
        guard task != .invalid else { result([""]); return }
        tasks[ticket] = task
        refresh = (ticket, activity.id, Date())
        result([ticket])
    }

    @objc func refreshV1(_ ticket: String, active: Double, pending: Double, result: @escaping ([Any]) -> Void) {
        let previous = Self.tail
        Self.tail = Task { @MainActor in
            await previous?.value
            if self.refresh?.ticket == ticket && UIApplication.shared.applicationState != .background {
                self.cancelRefreshV1()
                result([NSNull()])
                return
            }
            var confirmed = false
            defer {
                if self.refresh?.ticket == ticket {
                    if confirmed { self.cancelRefreshV1() } else { self.clear() }
                }
                result([confirmed])
            }
            guard let current = self.refresh, current.ticket == ticket,
                  (0..<15).contains(Date().timeIntervalSince(current.started)),
                  UIApplication.shared.applicationState == .background,
                  ActivityAuthorizationInfo().areActivitiesEnabled,
                  let activity = Activity<LockStatus>.activities.first(where: { $0.id == current.id }),
                  activity.activityState == .active,
                  let runs = Int(exactly: active), let approvals = Int(exactly: pending),
                  runs >= 0, approvals >= 0, runs > 0 || approvals > 0 else { return }
            let old = activity.content.state
            let state = LockStatus.ContentState(active: runs, pending: approvals,
                activeLabel: old.activeLabel, pendingLabel: old.pendingLabel)
            await activity.update(ActivityContent(state: state, staleDate: current.started.addingTimeInterval(45)))
            confirmed = self.refresh?.ticket == ticket && activity.activityState == .active
        }
    }

    @objc func clear() {
        let ticket = refresh?.ticket
        refresh = nil
        Self.waiter = nil
        enqueue(nil) { _ in
            if let ticket { self.releaseTask(ticket) }
        }
    }

    // React dispatches this module on the main queue. Serialize ActivityKit awaits
    // so a delayed update cannot overtake a later logout or account switch.
    private func enqueue(_ state: LockStatus.ContentState?, start: Bool = false, result: (([Any]) -> Void)? = nil) {
        let previous = Self.tail
        let deadline = Date().addingTimeInterval(45)
        Self.tail = Task { @MainActor in
            await previous?.value
            var confirmed = false
            defer { result?([confirmed]) }
            let activities = Activity<LockStatus>.activities
            guard let state, ActivityAuthorizationInfo().areActivitiesEnabled,
                  deadline > Date(), UIApplication.shared.applicationState == .active else {
                for activity in activities { await activity.end(nil, dismissalPolicy: .immediate) }
                return
            }
            let content = ActivityContent(state: state, staleDate: deadline)
            if let first = activities.first {
                await first.update(content)
                confirmed = first.activityState == .active
                for extra in activities.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
            } else if start {
                let activity = try? Activity.request(attributes: LockStatus(), content: content, pushType: nil)
                confirmed = activity?.activityState == .active
            }
        }
    }
}
