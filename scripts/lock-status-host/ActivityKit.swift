// Stand-ins for the few ActivityKit calls of LockBridge.swift, so that scripts/check-lock-status.swift can run it on a Mac.
import Foundation

public protocol ActivityAttributes: Codable { associatedtype ContentState: Codable & Hashable }
public struct ActivityContent<State> {
    public let state: State
    public let staleDate: Date?
    public init(state: State, staleDate: Date?) { self.state = state; self.staleDate = staleDate }
}
public enum ActivityState { case active, stale, ended, dismissed }
public enum ActivityUIDismissalPolicy { case immediate }
public struct PushType {}
/// What the check sets and holds back.
public enum Phone {
    public static var allowed = true
    public static var shown: [AnyObject] = []
    /// While true an update waits inside the system.
    public static var slow = false
}
public struct ActivityAuthorizationInfo {
    public init() {}
    public var areActivitiesEnabled: Bool { Phone.allowed }
}
public final class Activity<Attributes: ActivityAttributes> {
    public let id = UUID().uuidString
    public var activityState = ActivityState.active
    public private(set) var content: ActivityContent<Attributes.ContentState>
    init(_ content: ActivityContent<Attributes.ContentState>) { self.content = content }
    public static var activities: [Activity] { Phone.shown.compactMap { $0 as? Activity } }
    public static func request(attributes: Attributes, content: ActivityContent<Attributes.ContentState>, pushType: PushType?) throws -> Activity {
        let activity = Activity(content)
        Phone.shown.append(activity)
        return activity
    }
    public func update(_ content: ActivityContent<Attributes.ContentState>) async {
        while Phone.slow { try? await Task.sleep(nanoseconds: 2_000_000) }
        guard activityState == .active || activityState == .stale else { return }
        self.content = content
        activityState = .active
    }
    public func end(_ content: ActivityContent<Attributes.ContentState>?, dismissalPolicy: ActivityUIDismissalPolicy) async {
        activityState = .dismissed
        Phone.shown.removeAll { $0 === self }
    }
}
