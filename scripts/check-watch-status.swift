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
        precondition(read() == WatchCounts(active: 1, pending: 2))
        precondition(read(9) == nil && read(35) == nil && read(foreground: false) == nil)
        precondition(read(request: Data("approve".utf8)) == nil)
        precondition(cache.publish(active: 0, pending: 0, start: false, now: instant(20)))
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
        print("Watch status checks passed")
    }
}
