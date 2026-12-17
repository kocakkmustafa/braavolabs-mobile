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

    @objc func clear() { enqueue(nil) }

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
