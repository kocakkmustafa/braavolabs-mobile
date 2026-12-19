import UIKit
import WatchConnectivity

@objc(BraavoWatchStatus)
final class WatchBridge: NSObject, WCSessionDelegate {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private var cache = WatchCache()
    private var activation: (([Any]) -> Void)?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(resign(_:)),
            name: UIApplication.willResignActiveNotification, object: nil)
    }

    @objc private func resign(_ event: Notification) { clear() }

    @objc func clear() {
        cache.clear()
        let callback = activation
        activation = nil
        callback?([false])
    }

    @objc func publishChecked(_ active: Double, pending: Double, activeLabel: String, pendingLabel: String,
                              start: Bool, result: @escaping ([Any]) -> Void) {
        guard WCSession.isSupported(), UIApplication.shared.applicationState == .active,
              cache.publish(active: active, pending: pending, start: start, now: .now)
        else { clear(); result([false]); return }
        let session = WCSession.default
        session.delegate = self
        if session.activationState == .activated {
            confirm(session, result)
        } else {
            activation = result
            session.activate()
        }
    }

    private func confirm(_ session: WCSession, _ callback: ([Any]) -> Void) {
        let ready = UIApplication.shared.applicationState == .active && session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
        if !ready { cache.clear() }
        callback([ready])
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            guard let callback = self.activation else { return }
            self.activation = nil
            self.confirm(session, callback)
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        guard !session.isReachable else { return }
        DispatchQueue.main.async { self.cache.disconnected() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) { DispatchQueue.main.async { self.clear() } }
    func sessionDidDeactivate(_ session: WCSession) { DispatchQueue.main.async { self.clear() } }

    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        DispatchQueue.main.async {
            guard self.activation == nil else { replyHandler(Data()); return }
            let allowed = session.activationState == .activated &&
                session.isReachable && session.isPaired && session.isWatchAppInstalled && UIApplication.shared.applicationState == .active
            replyHandler(self.cache.reply(to: messageData, foreground: allowed, now: .now))
        }
    }
}
