import UIKit
import WatchConnectivity

@objc(BraavoWatchStatus)
final class WatchBridge: NSObject, WCSessionDelegate {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private var cache = WatchCache()
    private var activation: (([Any]) -> Void)?
    // MOB-12: apart from the counts. The iPhone's own messages and the one awaited tap carry this
    // head (WatchLink.swift). No key, handle or signature of the iPhone is ever put into one.
    private static let decide = Data("decide-v1:".utf8)
    private var linking: (([Any]) -> Void)?
    private var tap: (([Any]) -> Void)?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(resign(_:)),
            name: UIApplication.willResignActiveNotification, object: nil)
    }

    @objc private func resign(_ event: Notification) { clear(); endTap() }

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

    private func reachable(_ session: WCSession) -> Bool {
        session.activationState == .activated && session.isPaired && session.isWatchAppInstalled && session.isReachable
    }

    // Answers once: true when the Watch app is in front and can be asked, false after three seconds.
    @objc func link(_ result: @escaping ([Any]) -> Void) {
        guard linking == nil, WCSession.isSupported(), UIApplication.shared.applicationState == .active else { result([false]); return }
        let session = WCSession.default
        session.delegate = self
        linking = result
        if session.activationState != .activated { session.activate() }
        settleLink(session)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.settleLink(session, final: true) }
    }

    private func settleLink(_ session: WCSession, final: Bool = false) {
        guard let callback = linking else { return }
        let ready = reachable(session)
        guard ready || final else { return }
        linking = nil
        callback([ready])
    }

    @objc func tell(_ message: String, result: @escaping ([Any]) -> Void) {
        guard WCSession.isSupported(), message.utf8.count <= 32_000, reachable(WCSession.default) else { result([NSNull()]); return }
        WCSession.default.sendMessageData(Self.decide + Data(message.utf8), replyHandler: { data in
            let text: Any = (data.count <= 2048 ? String(data: data, encoding: .utf8) : nil) ?? NSNull()
            DispatchQueue.main.async { result([text]) }
        }, errorHandler: { _ in DispatchQueue.main.async { result([NSNull()]) } })
    }

    @objc func nextTap(_ result: @escaping ([Any]) -> Void) {
        endTap()
        tap = result
    }

    @objc func endTap() {
        let callback = tap
        tap = nil
        callback?([NSNull()])
    }

    private func take(_ data: Data, _ session: WCSession) -> Data {
        guard UIApplication.shared.applicationState == .active, reachable(session), data.count <= 1024,
              let text = String(data: data.dropFirst(Self.decide.count), encoding: .utf8), let callback = tap else { return Data("no".utf8) }
        tap = nil
        callback([text])
        return Data("ok".utf8)
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            self.settleLink(session)
            guard let callback = self.activation else { return }
            self.activation = nil
            self.confirm(session, callback)
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        guard !session.isReachable else { DispatchQueue.main.async { self.settleLink(session) }; return }
        DispatchQueue.main.async { self.cache.disconnected() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) { DispatchQueue.main.async { self.clear(); self.endTap() } }
    func sessionDidDeactivate(_ session: WCSession) { DispatchQueue.main.async { self.clear(); self.endTap() } }

    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        DispatchQueue.main.async {
            if messageData.starts(with: Self.decide) { replyHandler(self.take(messageData, session)); return }
            guard self.activation == nil else { replyHandler(Data()); return }
            let allowed = session.activationState == .activated &&
                session.isReachable && session.isPaired && session.isWatchAppInstalled && UIApplication.shared.applicationState == .active
            replyHandler(self.cache.reply(to: messageData, foreground: allowed, now: .now))
        }
    }
}
