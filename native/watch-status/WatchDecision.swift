import Foundation
import CryptoKit
import Security

// MOB-12: the Watch's own single-use decision signer. It signs only the
// braavo.watch-decision input for its own Watch ids (watch:/wkey:), once per
// grant, inside the grant window. It never signs braavo.signed-approval or any
// phone-namespaced input, and nothing from the phone key reaches it.
// Pattern matches lib/watchDecision.ts byte for byte (tested). OFF: no caller.
// The key and the used-grant set live only in memory for this Watch app
// session; the server stays the authority (enrolled key, single-use consume).
enum WatchDecision {
    static let maxWindowMs: Int64 = 120_000

    static func prefix(tenant: String, user: String, device: String, key: String) -> String? {
        guard [tenant, user].allSatisfy({ $0.wholeMatch(of: #/(?!(phone|key|watch|wkey):)[A-Za-z0-9_:-]{1,200}/#) != nil }),
              device.wholeMatch(of: #/watch:[a-f0-9]{32}/#) != nil,
              key.wholeMatch(of: #/wkey:[a-f0-9]{32}/#) != nil
        else { return nil }
        return "[\"braavo.watch-decision\",1,\"ES256\",\"\(tenant)\",\"\(user)\",\"\(device)\",\"\(key)\","
    }

    // Returns the grant id and expiry when the input is exactly one Watch decision.
    // Byte comparison and ASCII only, so no canonically equivalent variant passes.
    static func parse(_ input: String, prefix: String) -> (grant: String, expiresAtMs: Int64)? {
        let bytes = Array(input.utf8), head = Array(prefix.utf8)
        guard bytes.count <= 1024, bytes.allSatisfy({ $0 < 0x80 }), bytes.starts(with: head),
              let tail = String(bytes: bytes[head.count...], encoding: .ascii),
              let match = tail.wholeMatch(of: #/"wg1_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","p16_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]/#)
        else { return nil }
        let fields = match.output.0.split(separator: ",")
        guard fields.count == 6, let expiry = Int64(fields[4]) else { return nil }
        return (String(fields[0].dropFirst().dropLast()), expiry)
    }
}

final class WatchDecisionKey {
    private let signer: (Data) throws -> Data
    private let prefix: String
    private let lock = NSLock()
    private var used = Set<String>()
    let publicKey: Data

    // Volatile Secure Enclave key, usable only with user presence (wrist or
    // passcode) on each signature. No software fallback: nil when unavailable.
    static func open(tenant: String, user: String, device: String, key: String) -> WatchDecisionKey? {
        guard SecureEnclave.isAvailable,
              let prefix = WatchDecision.prefix(tenant: tenant, user: user, device: device, key: key),
              let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                  [.privateKeyUsage, .userPresence], nil),
              let generated = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: acl)
        else { return nil }
        return WatchDecisionKey(prefix: prefix, publicKey: generated.publicKey.x963Representation) {
            try generated.signature(for: $0).rawRepresentation
        }
    }

    init(prefix: String, publicKey: Data, signer: @escaping (Data) throws -> Data) {
        self.prefix = prefix
        self.publicKey = publicKey
        self.signer = signer
    }

    // One attempt per grant, including failures: the grant is spent before signing.
    func sign(_ input: String, nowMs: Int64) -> String? {
        guard let parsed = WatchDecision.parse(input, prefix: prefix),
              parsed.expiresAtMs > nowMs, parsed.expiresAtMs <= nowMs + WatchDecision.maxWindowMs
        else { return nil }
        lock.lock()
        let fresh = used.insert(parsed.grant).inserted
        lock.unlock()
        guard fresh, let raw = try? signer(Data(input.utf8)), raw.count == 64 else { return nil }
        return raw.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
