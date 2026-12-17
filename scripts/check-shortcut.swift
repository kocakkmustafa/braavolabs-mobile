@main
struct CheckShortcut {
    static func main() {
        var cache = PendingCount()
        let now = ContinuousClock.now
        precondition(cache.current(now: now) == nil)
        precondition(!cache.publish(3, start: false, now: now))
        precondition(cache.publish(0, start: true, now: now))
        let initial = cache.current(now: now)
        precondition(initial?.count == 0)
        precondition(cache.current(now: now + .seconds(20)) == nil)
        precondition(cache.publish(0, start: false, now: now + .seconds(21)))
        precondition(cache.current(now: now + .seconds(21)) != initial)
        for count in [-1, 0.5, .infinity, .nan, 9_007_199_254_740_992] as [Double] {
            precondition(!cache.publish(count, start: true, now: now))
            precondition(cache.current(now: now) == nil)
        }
        precondition(cache.publish(3, start: true, now: now))
        let before = cache.current(now: now)
        precondition(cache.publish(3, start: false, now: now))
        precondition(cache.current(now: now) == before)
        precondition(cache.publish(4, start: false, now: now))
        precondition(cache.publish(3, start: false, now: now))
        precondition(cache.current(now: now) != before)
        let prior = cache.current(now: now)
        cache.clear()
        precondition(cache.current(now: now) == nil)
        precondition(cache.publish(3, start: true, now: now))
        precondition(cache.current(now: now) != prior)
        print("Pending count checks passed")
    }
}
