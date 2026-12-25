import ExpoModulesCore
import ExpoNotifications
import UIKit
import UserNotifications

// EK4-05: the answer to a question on its notification. The system handles the field and the dictation and,
// for a tap on the Watch, hands the answer to this app on the iPhone in the background. expo-notifications
// gives the words to lib/sessionReply.ts; this part keeps the app awake until they are sent, and says so
// when the app could not send them. Without the reply action (its switch is OFF) nothing here runs.
final class SessionReplyHost: NSObject, NotificationDelegate {
    static let shared = SessionReplyHost()
    static let action = "braavo.reply"
    static let wordsKey = "braavo.reply.notSent"
    private var desk = ReplyDesk()
    private var tasks: [String: UIBackgroundTaskIdentifier] = [:]

    // Called on the main thread by the notification center. Completion stays with Expo.
    func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
        guard response.actionIdentifier == Self.action else { return false }
        let id = response.notification.request.identifier
        guard desk.arrive(id, at: ProcessInfo.processInfo.systemUptime) else { return false }
        tasks[id] = UIApplication.shared.beginBackgroundTask(withName: Self.action) { [weak self] in self?.end(id) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 22) { [weak self] in self?.end(id) }
        return false
    }

    func take(_ id: String) -> Bool { desk.take(id, at: ProcessInfo.processInfo.systemUptime) }

    func end(_ id: String) {
        if desk.end(id) { tellNotSent(id) }
        guard let task = tasks.removeValue(forKey: id), task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
    }

    // The words come from the app, in its language (lib/sessionReply.ts).
    private func tellNotSent(_ id: String) {
        guard let words = UserDefaults.standard.string(forKey: Self.wordsKey) else { return }
        let content = UNMutableNotificationContent()
        content.title = "Braavolabs"
        content.body = words
        content.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "reply-" + id, content: content, trigger: nil))
    }
}

public final class SessionReplySubscriber: ExpoAppDelegateSubscriber {
    public func application(_ application: UIApplication,
                            didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        NotificationCenterManager.shared.addDelegate(SessionReplyHost.shared)
        return true
    }
}

public final class SessionReplyModule: Module {
    public func definition() -> ModuleDefinition {
        Name("SessionReply")
        Function("words") { (notSent: String) in UserDefaults.standard.set(notSent, forKey: SessionReplyHost.wordsKey) }
        // On the main queue: after the callback above, which runs there in one piece.
        AsyncFunction("take") { (id: String) -> Bool in SessionReplyHost.shared.take(id) }.runOnQueue(.main)
        AsyncFunction("done") { (id: String) in SessionReplyHost.shared.end(id) }.runOnQueue(.main)
    }
}
