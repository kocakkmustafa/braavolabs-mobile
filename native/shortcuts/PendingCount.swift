struct PendingCount {
    struct Grant: Equatable {
        let revision: UInt64
        let count: Int
    }

    private var revision: UInt64 = 0
    private var grant: Grant?
    private var expires: ContinuousClock.Instant = .now

    mutating func clear() {
        revision &+= 1
        grant = nil
    }

    mutating func publish(_ pending: Double, start: Bool, now: ContinuousClock.Instant) -> Bool {
        guard let count = Int(exactly: pending), (0...9_007_199_254_740_991).contains(count),
              start || grant != nil else { clear(); return false }
        if start || now >= expires || grant?.count != count { clear() }
        grant = Grant(revision: revision, count: count)
        expires = now + .seconds(20)
        return true
    }

    func current(now: ContinuousClock.Instant) -> Grant? {
        now < expires ? grant : nil
    }
}
