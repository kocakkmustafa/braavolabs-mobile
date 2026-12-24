import SwiftUI
import WatchConnectivity

final class WatchReader: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var counts: WatchCounts?
    @Published private(set) var reviewing = false
    @Published private(set) var loading = false
    private var revision = 0
    @Published private(set) var showPhoneHint = false
    // MOB-12: the review that the iPhone offers, and the one tap on it.
    let desk = WatchDesk()

    // What the iPhone app does not have its switches on for never arrives here.
    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        DispatchQueue.main.async { self.desk.receive(messageData, reply: replyHandler) }
    }

    func choose(_ choice: WatchDesk.Choice) {
        guard let message = desk.choose(choice) else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else { desk.notTaken(); return }
        session.sendMessageData(message, replyHandler: { data in
            if data != Data("ok".utf8) { DispatchQueue.main.async { self.desk.notTaken() } }
        }, errorHandler: { _ in DispatchQueue.main.async { self.desk.notTaken() } })
    }

    func reset() {
        revision += 1
        loading = false
        reviewing = false
        showPhoneHint = false
        counts = nil
    }

    func review() {
        guard let request = counts?.reviewRequest, !reviewing else { return }
        reset()
        reviewing = true
        send(request)
    }

    func refresh() {
        guard !reviewing else { return }
        counts = nil
        send(WatchCounts.request)
    }

    private func send(_ message: Data) {
        guard WCSession.isSupported() else { reset(); return }
        let session = WCSession.default
        if session.activationState != .activated {
            reset()
            loading = true
            session.delegate = self
            session.activate()
            return
        }
        guard session.isReachable else { reset(); return }
        revision += 1
        loading = true
        let request = revision
        let issued = ContinuousClock.now
        session.sendMessageData(message, replyHandler: { data in
            DispatchQueue.main.async {
                guard self.revision == request else { return }
                guard issued.duration(to: .now) < .seconds(5) else { self.reset(); return }
                guard session.isReachable else { self.reset(); return }
                self.loading = false
                if self.reviewing {
                    guard data == WatchCounts.phoneOnly else { self.reset(); return }
                    self.showPhoneHint = true
                } else {
                    self.counts = WatchCounts.read(data)
                }
            }
        }, errorHandler: { _ in
            DispatchQueue.main.async { if self.revision == request { self.reset() } }
        })
        Task { @MainActor in
            try? await Task.sleep(until: issued.advanced(by: .seconds(8)), clock: .continuous)
            if self.revision == request { self.reset() }
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        guard !session.isReachable else { return }
        DispatchQueue.main.async { self.reset() }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            guard self.loading else { return }
            guard activationState == .activated, error == nil else { self.reset(); return }
            self.refresh()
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
                if desk.state != .idle, phase == .active {
                    decision
                } else if let counts = reader.counts, phase == .active {
                    metric("active", symbol: "waveform", value: counts.active, color: .mint)
                    metric("pending", symbol: "checkmark.shield", value: counts.pending, color: .orange)
                    if counts.pending > 0 {
                        Button("review") { reader.review() }
                            .privacySensitive()
                    }
                } else if (reader.reviewing || reader.loading) && phase == .active {
                    if reader.showPhoneHint {
                        Text("phoneOnly").font(.footnote).privacySensitive()
                    } else {
                        ProgressView()
                    }
                } else {
                    Text("unavailable").font(.footnote).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .task(id: phase) {
            reader.reset()
            // A passcode prompt makes the app inactive for a moment: only leaving it ends an offer.
            if phase == .background { desk.rest() }
            guard phase == .active else { return }
            while !Task.isCancelled {
                desk.expire()
                reader.refresh()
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
        case .approved: Text("approved").font(.footnote)
        case .rejected: Text("rejected").font(.footnote)
        case .unknown: Text("unknown").font(.footnote)
        case .notSent: Text("notSent").font(.footnote)
        }
    }

    private func metric(_ label: LocalizedStringKey, symbol: String, value: Int, color: Color) -> some View {
        VStack(alignment: .leading) {
            Label(label, systemImage: symbol).font(.caption).foregroundStyle(color)
            Text(value, format: .number).font(.title2).monospacedDigit()
        }
        .accessibilityElement(children: .combine)
        .privacySensitive()
    }
}
