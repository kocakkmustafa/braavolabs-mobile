import UIKit
import WatchConnectivity

@objc(BraavoWatchStatus)
final class WatchBridge: NSObject, WCSessionDelegate {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private var cache = WatchCache()
    private var activation: (([Any]) -> Void)?

    @objc func clear() {
        cache.clear()
        let callback = activation
        activation = nil
        callback?([false])
    }

    @objc func publishChecked(_ active: Double, pending: Double, activeLabel: String, pendingLabel: String,
                              start: Bool, result: @escaping ([Any]) -> Void) {
        guard WCSession.isSupported(), UIApplication.shared.applicationState == .active,
              cache.publish(active: active, pending: pending, start: start, now: ProcessInfo.processInfo.systemUptime)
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
        let ready = session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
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

    func sessionDidBecomeInactive(_ session: WCSession) { DispatchQueue.main.async { self.clear() } }
    func sessionDidDeactivate(_ session: WCSession) { DispatchQueue.main.async { self.clear() } }

    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        DispatchQueue.main.async {
            let allowed = self.activation == nil && session.activationState == .activated &&
                session.isPaired && session.isWatchAppInstalled && UIApplication.shared.applicationState == .active
            replyHandler(self.cache.reply(to: messageData, foreground: allowed, now: ProcessInfo.processInfo.systemUptime))
        }
    }
}
