import Foundation
import CryptoKit
import Security

// MOB-12: the Watch's own single-use decision signer. It signs only the
// braavo.watch-decision input for its own Watch ids (watch:/wkey:), once per
// grant, inside the grant window. It never signs braavo.signed-approval or any
// phone-namespaced input, and nothing from the phone key reaches it.
// Pattern matches lib/watchDecision.ts byte for byte (tested). The one caller
// is WatchLink.swift, which acts only on messages of an iPhone app with its switches on.
// The key and the used-grant set live only in memory for this Watch app
// session; the server stays the authority (enrolled key, single-use consume).
enum WatchDecision {
    static let maxWindowMs: Int64 = 120_000

    static func prefix(tenant: String, user: String, device: String, key: String) -> String? {
        guard [tenant, user].allSatisfy({ $0.wholeMatch(of: #/(?!([Pp][Hh][Oo][Nn][Ee]|[Kk][Ee][Yy]|[Ww][Aa][Tt][Cc][Hh]|[Ww][Kk][Ee][Yy]):)[A-Za-z0-9_:-]{1,200}/#) != nil }),
              device.wholeMatch(of: #/watch:[a-f0-9]{32}/#) != nil,
              key.wholeMatch(of: #/wkey:[a-f0-9]{32}/#) != nil
        else { return nil }
        return "[\"braavo.watch-decision\",1,\"ES256\",\"\(tenant)\",\"\(user)\",\"\(device)\",\"\(key)\","
    }

    // Returns the grant, approval, expiry and decision when the input is exactly one Watch decision.
    // Byte comparison and ASCII only, so no canonically equivalent variant passes.
    static func parse(_ input: String, prefix: String) -> (grant: String, approval: String, expiresAtMs: Int64, decision: String)? {
        let bytes = Array(input.utf8), head = Array(prefix.utf8)
        guard bytes.count <= 1024, bytes.allSatisfy({ $0 < 0x80 }), bytes.starts(with: head),
              let tail = String(bytes: bytes[head.count...], encoding: .ascii),
              let match = tail.wholeMatch(of: #/"wg1_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","p16_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]/#)
        else { return nil }
        let fields = match.output.0.split(separator: ",")
        guard fields.count == 6, let expiry = Int64(fields[4]) else { return nil }
        let bare = { (field: Substring) in String(field.dropFirst().dropLast()) }
        return (bare(fields[0]), bare(fields[1]), expiry, bare(fields[5].dropLast()))
    }
}

final class WatchDecisionKey {
    private let signer: (Data) throws -> Data
    private let prefix: String
    private let account: String
    private let watch: String
    private let lock = NSLock()
    private var used = Set<String>()
    let publicKey: Data

    // Volatile Secure Enclave key, usable only with user presence (wrist or
    // passcode) on each signature. No software fallback: nil when unavailable.
    static func open(tenant: String, user: String, device: String, key: String) -> WatchDecisionKey? {
        guard SecureEnclave.isAvailable,
              let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                  [.privateKeyUsage, .userPresence], nil),
              let generated = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: acl)
        else { return nil }
        return WatchDecisionKey(tenant: tenant, user: user, device: device, key: key, publicKey: generated.publicKey.x963Representation) {
            try generated.signature(for: $0).rawRepresentation
        }
    }

    init?(tenant: String, user: String, device: String, key: String, publicKey: Data, signer: @escaping (Data) throws -> Data) {
        guard let prefix = WatchDecision.prefix(tenant: tenant, user: user, device: device, key: key) else { return nil }
        self.prefix = prefix
        account = "\"\(tenant)\",\"\(user)\""
        watch = "\"\(device)\",\"\(key)\""
        self.publicKey = publicKey
        self.signer = signer
    }

    // Shows the server that the Watch holds this key, for one iPhone key and a short time. The text is
    // built here (lib/watchEnrollment.ts possessionInput, tested), never taken from the iPhone.
    func possession(phoneDevice: String, phoneKey: String, expiresAtMs: Int64) -> String? {
        guard phoneDevice.wholeMatch(of: #/phone:[a-f0-9]{32}/#) != nil, phoneKey.wholeMatch(of: #/key:[a-f0-9]{32}/#) != nil,
              expiresAtMs > 0 else { return nil }
        let hex = publicKey.map { String(format: "%02x", $0) }.joined()
        return signature("[\"braavo.watch-possession\",1,\"ES256\",\(account),\"\(phoneDevice)\",\"\(phoneKey)\",\(watch),\"\(hex)\",\(expiresAtMs)]")
    }

    // One attempt per grant, including failures: the grant is spent before signing. Only for the
    // approval and the decision that the person just tapped on this Watch.
    func sign(_ input: String, approval: String, decision: String, nowMs: Int64) -> String? {
        guard let parsed = WatchDecision.parse(input, prefix: prefix), parsed.approval == approval, parsed.decision == decision,
              parsed.expiresAtMs > nowMs, parsed.expiresAtMs <= nowMs + WatchDecision.maxWindowMs
        else { return nil }
        lock.lock()
        let fresh = used.insert(parsed.grant).inserted
        lock.unlock()
        return fresh ? signature(input) : nil
    }

    private func signature(_ input: String) -> String? {
        guard let raw = try? signer(Data(input.utf8)), raw.count == 64 else { return nil }
        return raw.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
