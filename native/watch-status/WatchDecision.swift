import Foundation
import CryptoKit

// MOB-12: the Watch's own single-use decision signer. It signs only the
// braavo.watch-decision input for its own Watch ids (watch:/wkey:), once per
// grant, inside the grant window. It never signs braavo.signed-approval or any
// phone-namespaced input, and nothing from the phone key reaches it.
// Pattern matches lib/watchDecision.ts byte for byte (tested). OFF: no caller.
enum WatchDecision {
    static func prefix(tenant: String, user: String, device: String, key: String) -> String? {
        guard [tenant, user].allSatisfy({ $0.wholeMatch(of: #/[A-Za-z0-9_:-]{1,200}/#) != nil }),
              device.wholeMatch(of: #/watch:[a-f0-9]{32}/#) != nil,
              key.wholeMatch(of: #/wkey:[a-f0-9]{32}/#) != nil
        else { return nil }
        return "[\"braavo.watch-decision\",1,\"ES256\",\"\(tenant)\",\"\(user)\",\"\(device)\",\"\(key)\","
    }

    // Returns the grant id and expiry when the input is exactly one Watch decision.
    static func parse(_ input: String, prefix: String) -> (grant: String, expiresAtMs: Int64)? {
        guard input.utf8.count <= 1024, input.hasPrefix(prefix),
              let match = input.dropFirst(prefix.count).wholeMatch(of: #/"wg1_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","p16_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]/#)
        else { return nil }
        let fields = match.output.0.split(separator: ",")
        guard fields.count == 6, let expiry = Int64(fields[4]) else { return nil }
        return (String(fields[0].dropFirst().dropLast()), expiry)
    }
}

final class WatchDecisionKey {
    private let sign: (Data) throws -> Data
    private let prefix: String
    private var used = Set<String>()
    let publicKey: Data

    // Volatile Secure Enclave key for this Watch enrollment only; no software fallback.
    static func open(tenant: String, user: String, device: String, key: String) -> WatchDecisionKey? {
        guard SecureEnclave.isAvailable,
              let prefix = WatchDecision.prefix(tenant: tenant, user: user, device: device, key: key),
              let generated = try? SecureEnclave.P256.Signing.PrivateKey()
        else { return nil }
        return WatchDecisionKey(prefix: prefix, publicKey: generated.publicKey.x963Representation) {
            try generated.signature(for: $0).rawRepresentation
        }
    }

    init(prefix: String, publicKey: Data, sign: @escaping (Data) throws -> Data) {
        self.prefix = prefix
        self.publicKey = publicKey
        self.sign = sign
    }

    // One attempt per grant, including failures: the grant is spent before signing.
    func sign(_ input: String, nowMs: Int64) -> String? {
        guard let parsed = WatchDecision.parse(input, prefix: prefix),
              parsed.expiresAtMs > nowMs, parsed.expiresAtMs <= nowMs + 120_000,
              used.insert(parsed.grant).inserted,
              let raw = try? sign(Data(input.utf8)), raw.count == 64
        else { return nil }
        return raw.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
