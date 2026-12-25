import SwiftUI
import WatchConnectivity

// MOB-12 with EK4-05: the one screen of the Watch app. It shows the approval that is open on the
// iPhone and takes one tap on it. A question that waits for words is answered on its notification,
// which the system shows here by itself (modules/session-reply).
final class WatchReader: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var phoneNear = true
    let desk = WatchDesk()

    // What the iPhone app does not have its switches on for never arrives here.
    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        DispatchQueue.main.async { self.desk.receive(messageData, reply: replyHandler) }
    }

    // Live messages only: what the iPhone does not take now is never sent later.
    func choose(_ choice: WatchDesk.Choice) {
        guard let message = desk.choose(choice) else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else { desk.notTaken(); return }
        session.sendMessageData(message, replyHandler: { data in
            if data != Data("ok".utf8) { DispatchQueue.main.async { self.desk.notTaken() } }
        }, errorHandler: { _ in DispatchQueue.main.async { self.desk.notTaken() } })
    }

    func look() {
        guard WCSession.isSupported() else { phoneNear = false; return }
        let session = WCSession.default
        guard session.activationState == .activated else {
            session.delegate = self
            session.activate()
            return
        }
        if phoneNear != session.isReachable { phoneNear = session.isReachable }
    }

    func sessionReachabilityDidChange(_ session: WCSession) { DispatchQueue.main.async { self.look() } }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            if activationState == .activated { self.look() } else { self.phoneNear = false }
        }
    }
}

@main
struct WatchStatusApp: App {
    @StateObject private var reader = WatchReader()

    var body: some Scene {
        WindowGroup { WatchScreen(reader: reader, desk: reader.desk) }
    }
}

struct WatchScreen: View {
    @ObservedObject var reader: WatchReader
    @ObservedObject var desk: WatchDesk
    @Environment(\.scenePhase) private var phase

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(verbatim: "Braavolabs").font(.headline)
                if !reader.phoneNear, desk.state == .idle || desk.state == .offered {
                    Text("noPhone").font(.footnote)
                } else if desk.state != .idle {
                    // Nothing of a request is drawn while the app is not in front.
                    if phase == .active { decision }
                } else {
                    Text("idle").font(.footnote).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .task(id: phase) {
            // A passcode prompt makes the app inactive for a moment: only leaving it ends an offer.
            if phase == .background { desk.rest() }
            guard phase == .active else { return }
            while !Task.isCancelled {
                desk.expire()
                reader.look()
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
            }
        }
    }

    @ViewBuilder private var decision: some View {
        switch desk.state {
        case .idle: EmptyView()
        case .offered:
            if let offer = desk.offer {
                Text(verbatim: offer.text).font(.footnote).multilineTextAlignment(.leading)
                    .environment(\.layoutDirection, .leftToRight).privacySensitive()
                if offer.canApprove {
                    Button("approve") { reader.choose(.approved) }.tint(.mint)
                } else {
                    Text("approveOnPhone").font(.footnote).foregroundStyle(.secondary)
                }
                Button("reject", role: .destructive) { reader.choose(.rejected) }
            }
        case .sending: ProgressView { Text("sending") }
        case .approved: Label("approved", systemImage: "checkmark.circle").font(.footnote)
        case .rejected: Label("rejected", systemImage: "xmark.circle").font(.footnote)
        case .already: Text("already").font(.footnote)
        case .unknown: Text("unknown").font(.footnote)
        case .notSent: Text("notSent").font(.footnote)
        }
    }
}
