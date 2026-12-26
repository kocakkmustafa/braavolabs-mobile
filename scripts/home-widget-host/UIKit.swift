// Stand-ins for the few iPhone calls of WidgetBridge.swift, so that scripts/check-home-widget-bridge.swift can run it on a Mac.
import Foundation

public enum UIBackgroundFetchResult { case newData, noData, failed }
public struct UIBackgroundTaskIdentifier: Hashable {
    let id: Int
    public static let invalid = UIBackgroundTaskIdentifier(id: 0)
}
public final class UIApplication {
    public enum State { case active, inactive, background }
    public static let shared = UIApplication()
    public static let didEnterBackgroundNotification = Notification.Name("UIApplicationDidEnterBackgroundNotification")
    public var applicationState = State.active
    public var givesTime = true
    /// The background time that is open, with what the system calls when it is over.
    public private(set) var open: [UIBackgroundTaskIdentifier: () -> Void] = [:]
    private var last = 0
    public func beginBackgroundTask(withName: String?, expirationHandler: (() -> Void)?) -> UIBackgroundTaskIdentifier {
        guard givesTime else { return .invalid }
        last += 1
        let task = UIBackgroundTaskIdentifier(id: last)
        open[task] = expirationHandler ?? {}
        return task
    }
    public func endBackgroundTask(_ task: UIBackgroundTaskIdentifier) { open[task] = nil }
}
