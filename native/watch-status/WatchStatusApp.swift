import SwiftUI
import WatchConnectivity

final class WatchReader: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var counts: WatchCounts?
    @Published private(set) var reviewing = false
    @Published private(set) var loading = false
    private var revision = 0
    @Published private(set) var showPhoneHint = false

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
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text(verbatim: "Braavolabs").font(.headline)
                    if let counts = reader.counts, phase == .active {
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
                guard phase == .active else { return }
                while !Task.isCancelled {
                    reader.refresh()
                    do { try await Task.sleep(for: .seconds(5)) } catch { return }
                }
            }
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
