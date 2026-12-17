import ActivityKit
import Foundation
import UIKit

@objc(BraavoStatus)
final class LockBridge: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private static var tail: Task<Void, Never>?

    @objc func publish(_ active: Double, pending: Double, activeLabel: String, pendingLabel: String, start: Bool) {
        guard let runs = Int(exactly: active), let approvals = Int(exactly: pending),
              runs >= 0, approvals >= 0, runs > 0 || approvals > 0 else {
            clear()
            return
        }
        enqueue(.init(active: runs, pending: approvals, activeLabel: activeLabel, pendingLabel: pendingLabel), start: start)
    }

    @objc func clear() { enqueue(nil) }

    // React dispatches this module on the main queue. Serialize ActivityKit awaits
    // so a delayed update cannot overtake a later logout or account switch.
    private func enqueue(_ state: LockStatus.ContentState?, start: Bool = false) {
        let previous = Self.tail
        let deadline = Date().addingTimeInterval(45)
        Self.tail = Task { @MainActor in
            await previous?.value
            let activities = Activity<LockStatus>.activities
            guard let state, ActivityAuthorizationInfo().areActivitiesEnabled,
                  deadline > Date(), UIApplication.shared.applicationState == .active else {
                for activity in activities { await activity.end(nil, dismissalPolicy: .immediate) }
                return
            }
            let content = ActivityContent(state: state, staleDate: deadline)
            if let first = activities.first {
                await first.update(content)
                for extra in activities.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
            } else if start {
                _ = try? Activity.request(attributes: LockStatus(), content: content, pushType: nil)
            }
        }
    }
}
