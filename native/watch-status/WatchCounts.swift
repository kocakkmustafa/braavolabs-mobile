import Foundation

// Navigation hint only. No account, approval ID, action, or decision crosses WCSession.
struct WatchCounts: Codable, Equatable {
    static let request = Data("counts-v2".utf8)
    static let phoneOnly = Data("review-on-phone".utf8)
    let active: Int
    let pending: Int
    var ticket: UUID? = nil

    var reviewRequest: Data? {
        ticket.map { Data("review-v1:\($0.uuidString)".utf8) }
    }

    func encoded() -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return (try? encoder.encode(self)) ?? Data()
    }

    static func read(_ data: Data) -> WatchCounts? {
        guard data.count <= 128, let row = try? JSONDecoder().decode(Self.self, from: data),
              row.active >= 0, row.pending >= 0, (row.pending > 0) == (row.ticket != nil),
              row.encoded() == data else { return nil }
        return row
    }
}

struct WatchCache {
    private var sample: (counts: WatchCounts, time: ContinuousClock.Instant)?
    private var offered: (request: Data, time: ContinuousClock.Instant)?

    mutating func disconnected() { offered = nil }

    mutating func clear() { sample = nil; offered = nil }

    mutating func publish(active: Double, pending: Double, start: Bool, now: ContinuousClock.Instant) -> Bool {
        guard start || sample != nil, let runs = Int(exactly: active), let approvals = Int(exactly: pending),
              runs >= 0, approvals >= 0 else { clear(); return false }
        offered = nil
        sample = (WatchCounts(active: runs, pending: approvals), now)
        return true
    }

    mutating func reply(to request: Data, foreground: Bool, now: ContinuousClock.Instant) -> Data {
        guard foreground, let sample, now >= sample.time, sample.time.duration(to: now) < .seconds(25)
        else { clear(); return Data() }
        if request == WatchCounts.request {
            var counts = sample.counts
            if counts.pending > 0 {
                counts.ticket = UUID()
                offered = counts.reviewRequest.map { ($0, now) }
            }
            return counts.encoded()
        }
        // Only recheck the same foreground sharing visit. Even a valid ticket
        // cannot approve or reject. The phone must independently verify each item.
        guard let offer = offered, request == offer.request else { return Data() }
        offered = nil
        guard now >= offer.time, offer.time.duration(to: now) < .seconds(5) else { return Data() }
        return WatchCounts.phoneOnly
    }
}
