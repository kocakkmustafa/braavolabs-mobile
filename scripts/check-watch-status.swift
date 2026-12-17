// Synthetic host test of the exact model shared by phone and watch.
import Foundation

@main
struct CheckWatchStatus {
    static func main() {
        var cache = WatchCache()
        func read(_ time: Double = 10, foreground: Bool = true, request: Data = WatchCounts.request) -> WatchCounts? {
            WatchCounts.read(cache.reply(to: request, foreground: foreground, now: time))
        }
        precondition(read() == nil)
        precondition(!cache.publish(active: 1, pending: 2, start: false, now: 10))
        precondition(cache.publish(active: 1, pending: 2, start: true, now: 10))
        precondition(read() == WatchCounts(active: 1, pending: 2))
        precondition(read(9) == nil && read(35) == nil && read(foreground: false) == nil)
        precondition(read(request: Data("approve".utf8)) == nil)
        precondition(cache.publish(active: 0, pending: 0, start: false, now: 20))
        precondition(read(21) == WatchCounts(active: 0, pending: 0))
        precondition(!cache.publish(active: -1, pending: 3, start: false, now: 22))
        precondition(read(22) == nil)
        precondition(!cache.publish(active: .nan, pending: 1, start: true, now: 1))
        precondition(cache.publish(active: 1, pending: 0, start: true, now: 10))
        cache.clear()
        precondition(read() == nil)
        precondition(!cache.publish(active: 1, pending: 2, start: false, now: 10))
        precondition(WatchCounts.read(Data("{}".utf8)) == nil)
        precondition(WatchCounts.read(Data(#"{"active":-1,"pending":1}"#.utf8)) == nil)
        print("Watch status checks passed")
    }
}
