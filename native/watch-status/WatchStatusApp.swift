import SwiftUI
import WatchConnectivity

final class WatchReader: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var counts: WatchCounts?
    private var revision = 0
    private var displayed: Int?

    func reset() {
        revision += 1
        displayed = nil
        counts = nil
    }

    func refresh() {
        guard WCSession.isSupported() else { reset(); return }
        let session = WCSession.default
        if session.activationState != .activated {
            session.delegate = self
            session.activate()
            reset()
            return
        }
        guard session.isReachable else { reset(); return }
        revision += 1
        let request = revision
        let issued = ContinuousClock.now
        session.sendMessageData(WatchCounts.request, replyHandler: { data in
            DispatchQueue.main.async {
                guard self.revision == request else { return }
                guard issued.duration(to: .now) < .seconds(5) else { self.reset(); return }
                self.counts = WatchCounts.read(data)
                self.displayed = request
            }
        }, errorHandler: { _ in
            DispatchQueue.main.async { if self.revision == request { self.reset() } }
        })
        Task { @MainActor in
            try? await Task.sleep(until: issued.advanced(by: .seconds(8)), clock: .continuous)
            if self.displayed == request { self.counts = nil; self.displayed = nil }
        }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {}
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
