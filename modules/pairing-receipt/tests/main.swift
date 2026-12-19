// Run with swiftc apple/PairingReceipt.swift tests/main.swift -o <temporary executable>.
import Foundation

let body = ["kind": "pairing-challenge", "challengeId": String(repeating: "a", count: 64),
            "nonce": String(repeating: "0", count: 64)]
let silent = ["content-available": 1]
let remote: [AnyHashable: Any] = ["aps": silent, "body": body]
precondition(pairingReceipt(remote, active: true) == body)
precondition(pairingReceipt(remote, active: false) == nil)
precondition(pairingReceipt(["data": body, "aps": silent], active: true) == nil)
for aps: [String: Any] in [[:], ["content-available": true], ["content-available": 0],
                           ["content-available": 1, "alert": "visible"]] {
  precondition(pairingReceipt(["aps": aps, "body": body], active: true) == nil)
}
for (field, value) in [("kind", "approval"), ("nonce", String(repeating: "F", count: 64)),
                       ("challengeId", "short"), ("deviceId", "extra")] {
  var invalid = body
  invalid[field] = value
  precondition(pairingReceipt(["aps": silent, "body": invalid], active: true) == nil)
}
print("11 foreground receipt checks passed")
