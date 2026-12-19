// Synthetic host test of the exact model shared by phone and watch.
import Foundation

@main
struct CheckWatchStatus {
    static func main() {
        var cache = WatchCache()
        let origin = ContinuousClock.now
        func instant(_ seconds: Double) -> ContinuousClock.Instant { origin.advanced(by: .seconds(seconds)) }
        func read(_ time: Double = 10, foreground: Bool = true, request: Data = WatchCounts.request) -> WatchCounts? {
            WatchCounts.read(cache.reply(to: request, foreground: foreground, now: instant(time)))
        }
        precondition(read() == nil)
        precondition(!cache.publish(active: 1, pending: 2, start: false, now: instant(10)))
        precondition(cache.publish(active: 1, pending: 2, start: true, now: instant(10)))
        let first = read()!
        precondition(first.active == 1 && first.pending == 2)
        let ticket = first.reviewRequest!
        for action in ["approve", "reject", "APPROVED", "REJECTED", "braavo.signed-approval", "counts-v1"] {
            precondition(cache.reply(to: Data(action.utf8), foreground: true, now: instant(10)).isEmpty)
        }
        func review(_ data: Data, _ time: Double = 11) -> Data {
            cache.reply(to: data, foreground: true, now: instant(time))
        }
        precondition(review(ticket + Data(":APPROVED".utf8)).isEmpty)
        precondition(review(ticket + Data(":REJECTED".utf8)).isEmpty)
        precondition(review(ticket) == WatchCounts.phoneOnly)
        precondition(review(ticket).isEmpty)
        let disconnected = read()!.reviewRequest!
        cache.disconnected()
        precondition(review(disconnected).isEmpty)
        let expired = read()!.reviewRequest!
        precondition(review(expired, 15).isEmpty)
        let previous = read()!.reviewRequest!
        let current = read()!.reviewRequest!
        precondition(review(previous).isEmpty && review(current) == WatchCounts.phoneOnly)
        let oldUser = read()!.reviewRequest!
        cache.clear()
        precondition(cache.publish(active: 1, pending: 2, start: true, now: instant(10)))
        let newUser = read()!.reviewRequest!
        precondition(review(oldUser).isEmpty && review(newUser) == WatchCounts.phoneOnly)
        let lost = read()!.reviewRequest!
        precondition(read(foreground: false) == nil && review(lost).isEmpty && read() == nil)
        precondition(cache.publish(active: 1, pending: 2, start: true, now: instant(10)))
        precondition(read(9) == nil)
        precondition(cache.publish(active: 1, pending: 2, start: true, now: instant(10)))
        precondition(read(35) == nil)
        precondition(cache.publish(active: 1, pending: 2, start: true, now: instant(10)))
        let stale = read()!.reviewRequest!
        precondition(cache.publish(active: 0, pending: 0, start: false, now: instant(20)))
        precondition(review(stale, 21).isEmpty)
        precondition(read(21) == WatchCounts(active: 0, pending: 0))
        precondition(!cache.publish(active: -1, pending: 3, start: false, now: instant(22)))
        precondition(read(22) == nil)
        precondition(!cache.publish(active: .nan, pending: 1, start: true, now: instant(1)))
        precondition(cache.publish(active: 1, pending: 0, start: true, now: instant(10)))
        cache.clear()
        precondition(read() == nil)
        precondition(!cache.publish(active: 1, pending: 2, start: false, now: instant(10)))
        precondition(WatchCounts.read(Data("{}".utf8)) == nil)
        precondition(WatchCounts.read(Data(#"{"active":-1,"pending":1}"#.utf8)) == nil)
        precondition(WatchCounts.read(Data(#"{"active":0,"pending":1}"#.utf8)) == nil)
        precondition(WatchCounts.read(Data(#"{"active":0,"decision":"APPROVED","pending":0}"#.utf8)) == nil)
        print("Watch status checks passed")
    }
}
