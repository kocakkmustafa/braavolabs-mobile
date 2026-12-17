import ActivityKit
import Foundation

struct LockStatus: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let active: Int
        let pending: Int
        let activeLabel: String
        let pendingLabel: String
    }
}
