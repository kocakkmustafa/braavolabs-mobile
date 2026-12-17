import Foundation

// A paired watch can ask one question. No identifiers, bearer, free text or decisions.
struct WatchCounts: Codable, Equatable {
    static let request = Data("counts-v1".utf8)
    let active: Int
    let pending: Int

    static func read(_ data: Data) -> WatchCounts? {
        guard data.count <= 128, let row = try? JSONDecoder().decode(Self.self, from: data),
              row.active >= 0, row.pending >= 0 else { return nil }
        return row
    }
}

struct WatchCache {
    private var sample: (counts: WatchCounts, time: TimeInterval)?

    mutating func clear() { sample = nil }

    mutating func publish(active: Double, pending: Double, start: Bool, now: TimeInterval) -> Bool {
        guard start || sample != nil, let runs = Int(exactly: active), let approvals = Int(exactly: pending),
              runs >= 0, approvals >= 0 else { clear(); return false }
        sample = (WatchCounts(active: runs, pending: approvals), now)
        return true
    }

    func reply(to request: Data, foreground: Bool, now: TimeInterval) -> Data {
        guard foreground, request == WatchCounts.request, let sample,
              (0..<25).contains(now - sample.time) else { return Data() }
        return (try? JSONEncoder().encode(sample.counts)) ?? Data()
    }
}
