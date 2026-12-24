// Synthetic host test of the MOB-12 Watch signer (software key stands in for the enclave).
// swiftc -parse-as-library native/watch-status/WatchDecision.swift scripts/check-watch-decision.swift -o /tmp/x && /tmp/x
import Foundation
import CryptoKit

@main
struct CheckWatchDecision {
    static func main() {
        let tenant = "t_1", user = "u_1"
        let device = "watch:" + String(repeating: "a", count: 32), keyId = "wkey:" + String(repeating: "b", count: 32)
        let prefix = WatchDecision.prefix(tenant: tenant, user: user, device: device, key: keyId)!
        precondition(WatchDecision.prefix(tenant: tenant, user: user, device: "phone:abc", key: keyId) == nil)
        precondition(WatchDecision.prefix(tenant: tenant, user: user, device: device, key: "key:abc") == nil)
        let software = P256.Signing.PrivateKey()
        precondition(WatchDecision.prefix(tenant: "key:t", user: user, device: device, key: keyId) == nil)
        precondition(WatchDecision.prefix(tenant: tenant, user: "phone:u", device: device, key: keyId) == nil)
        for taken in ["KEY:t", "Phone:t", "wAtCh:t", "WKey:t"] {
            precondition(WatchDecision.prefix(tenant: taken, user: user, device: device, key: keyId) == nil)
        }
        precondition(WatchDecision.prefix(tenant: "keyring:t", user: user, device: device, key: keyId) != nil)
        let signer = WatchDecisionKey(tenant: tenant, user: user, device: device, key: keyId, publicKey: software.publicKey.x963Representation) {
            try software.signature(for: $0).rawRepresentation
        }!
        let now: Int64 = 1_800_000_000_000, approval = "p16_11111111-2222-4333-8444-555555555555"
        func input(_ grant: String, _ expiry: Int64 = 1_800_000_060_000, _ decision: String = "APPROVED") -> String {
            prefix + "\"wg1_\(grant)\",\"p16_11111111-2222-4333-8444-555555555555\",\"v1:" + String(repeating: "c", count: 64) +
                "\",\"" + String(repeating: "N", count: 32) + "\",\(expiry),\"\(decision)\"]"
        }
        let g1 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", g2 = "aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff"
        let signature = signer.sign(input(g1), approval: approval, decision: "APPROVED", nowMs: now)!
        precondition(signature.count == 86)
        var b64 = signature.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        b64 += "=="
        let raw = try! P256.Signing.ECDSASignature(rawRepresentation: Data(base64Encoded: b64)!)
        precondition(software.publicKey.isValidSignature(raw, for: Data(input(g1).utf8)))
        // Single use: the same grant never signs twice, not even the other decision.
        precondition(signer.sign(input(g1), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        precondition(signer.sign(input(g1, 1_800_000_060_000, "REJECTED"), approval: approval, decision: "REJECTED", nowMs: now) == nil)
        // Expired, too far ahead, phone protocol, phone ids and adjacent shapes are refused.
        precondition(signer.sign(input(g2, now), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        precondition(signer.sign(input(g2, now + 120_001), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        let phone = input(g2).replacingOccurrences(of: "braavo.watch-decision", with: "braavo.signed-approval")
        precondition(signer.sign(phone, approval: approval, decision: "APPROVED", nowMs: now) == nil)
        precondition(signer.sign(input(g2).replacingOccurrences(of: "\"APPROVED\"", with: "\"MAYBE\""), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        precondition(signer.sign(input(g2).replacingOccurrences(of: "\"p16_", with: "\"pr16_"), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        precondition(signer.sign(input(g2) + " ", approval: approval, decision: "APPROVED", nowMs: now) == nil)
        // A phone artifact tail under the Watch prefix, and a non-ASCII equivalent, are refused.
        let artifactTail = "\"s_1\",\"r_1\",\"11111111-2222-4333-8444-555555555555\",\"11111111-2222-4333-8444-555555555556\",\"v1:" +
            String(repeating: "c", count: 64) + "\",\"" + String(repeating: "N", count: 32) + "\",1800000060000,\"APPROVED\"]"
        precondition(signer.sign(prefix + artifactTail, approval: approval, decision: "APPROVED", nowMs: now) == nil)
        let kelvin = WatchDecisionKey(tenant: "K", user: user, device: device, key: keyId, publicKey: Data()) { _ in Data(count: 64) }!
        precondition(kelvin.sign(input(g2).replacingOccurrences(of: "\"t_1\"", with: "\"\u{212A}\""), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        // Another approval or the other choice than the one tapped is refused and does not spend the grant.
        precondition(signer.sign(input(g2), approval: approval.replacingOccurrences(of: "p16_1", with: "p16_2"), decision: "APPROVED", nowMs: now) == nil)
        precondition(signer.sign(input(g2), approval: approval, decision: "REJECTED", nowMs: now) == nil)
        // Possession: exactly this text, only for iPhone ids, and never usable as a decision.
        let phoneDevice = "phone:" + String(repeating: "d", count: 32), phoneKey = "key:" + String(repeating: "e", count: 32)
        let hex = software.publicKey.x963Representation.map { String(format: "%02x", $0) }.joined()
        let text = "[\"braavo.watch-possession\",1,\"ES256\",\"t_1\",\"u_1\",\"\(phoneDevice)\",\"\(phoneKey)\",\"\(device)\",\"\(keyId)\",\"\(hex)\",1800000060000]"
        let held = signer.possession(phoneDevice: phoneDevice, phoneKey: phoneKey, expiresAtMs: 1_800_000_060_000)!
        let bytes = Data(base64Encoded: held.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + "==")!
        precondition(software.publicKey.isValidSignature(try! P256.Signing.ECDSASignature(rawRepresentation: bytes), for: Data(text.utf8)))
        precondition(signer.possession(phoneDevice: device, phoneKey: phoneKey, expiresAtMs: 1_800_000_060_000) == nil)
        precondition(signer.possession(phoneDevice: phoneDevice, phoneKey: "key:\",\"x", expiresAtMs: 1_800_000_060_000) == nil)
        // A refused grant was not spent; it can still be signed once.
        precondition(signer.sign(input(g2, 1_800_000_060_000, "REJECTED"), approval: approval, decision: "REJECTED", nowMs: now) != nil)
        // A failing enclave call still spends the grant (no retry).
        var calls = 0
        let failing = WatchDecisionKey(tenant: tenant, user: user, device: device, key: keyId, publicKey: Data()) { _ in
            calls += 1
            struct Denied: Error {}
            throw Denied()
        }!
        let g3 = "aaaaaaaa-bbbb-4ccc-8ddd-000000000000"
        precondition(failing.sign(input(g3), approval: approval, decision: "APPROVED", nowMs: now) == nil && calls == 1)
        precondition(failing.sign(input(g3), approval: approval, decision: "APPROVED", nowMs: now) == nil && calls == 1)
        let short = WatchDecisionKey(tenant: tenant, user: user, device: device, key: keyId, publicKey: Data()) { _ in Data(count: 63) }!
        precondition(short.sign(input(g3), approval: approval, decision: "APPROVED", nowMs: now) == nil && short.sign(input(g3), approval: approval, decision: "APPROVED", nowMs: now) == nil)
        print("check-watch-decision: ok")
    }
}
