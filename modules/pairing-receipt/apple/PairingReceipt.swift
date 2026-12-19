import Foundation
import CoreFoundation

// Expo's APNs transport puts the sender's data in userInfo.body.
func pairingReceipt(_ info: [AnyHashable: Any], active: Bool) -> [String: String]? {
  guard active, let aps = info["aps"] as? [String: Any],
        aps.count == 1, let flag = aps["content-available"] as? NSNumber,
        CFGetTypeID(flag) != CFBooleanGetTypeID(), flag == 1,
        let body = info["body"] as? [String: String], body.count == 3,
        body["kind"] == "pairing-challenge",
        let id = body["challengeId"], let nonce = body["nonce"] else { return nil }
  for value in [id, nonce] {
    guard value.utf8.count == 64,
          value.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
  }
  return body
}
