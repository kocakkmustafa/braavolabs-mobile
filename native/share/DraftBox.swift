import Foundation
import CryptoKit

// Only a public invitation and a sealed response cross processes. An app
// restart destroys the private key. Neither account IDs nor tokens leave JS.
final class DraftBox {
    struct Offer: Codable, Equatable {
        let id: UUID
        let opened: Date
        let publicKey: Data

        func valid(_ now: Date) -> Bool {
            (0..<120).contains(now.timeIntervalSince(opened)) && publicKey.count == 32
        }
        var info: Data { Data(("braavo.local-draft.v1/" + id.uuidString).utf8) }
        func response(_ dir: URL) -> URL { dir.appendingPathComponent(id.uuidString) }
    }

    private let dir: URL
    private var pending: (Offer, Curve25519.KeyAgreement.PrivateKey)?
    init(dir: URL) { self.dir = dir }

    static func directory() -> URL? {
        guard let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "__SHARE_GROUP__") else { return nil }
        return root.appendingPathComponent("Library/Caches/BraavoDraft", isDirectory: true)
    }

    static func offer(_ dir: URL, _ now: Date) -> Offer? {
        guard let data = try? Data(contentsOf: dir.appendingPathComponent("offer")), data.count <= 512,
              let value = try? JSONDecoder().decode(Offer.self, from: data), value.valid(now) else { return nil }
        return value
    }

    func arm(_ now: Date) throws -> Offer {
        pending = nil
        let files = FileManager.default
        if files.fileExists(atPath: dir.path) { try files.removeItem(at: dir) }
        try files.createDirectory(at: dir, withIntermediateDirectories: true)
        let key = Curve25519.KeyAgreement.PrivateKey()
        let invite = Offer(id: UUID(), opened: now, publicKey: key.publicKey.rawRepresentation)
        try JSONEncoder().encode(invite).write(to: dir.appendingPathComponent("offer"), options: .atomic)
        pending = (invite, key)
        return invite
    }

    func cancel(_ id: UUID) {
        guard pending?.0.id == id else { return }
        pending = nil
        try? FileManager.default.removeItem(at: dir)
    }

    static func put(_ text: String, _ invite: Offer, _ dir: URL, _ now: Date) -> Bool {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !text.contains("\0"),
              text.utf16.count <= 4000, text.utf8.count <= 4096, offer(dir, now) == invite else { return false }
        do {
            let key = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: invite.publicKey)
            var sender = try HPKE.Sender(recipientKey: key, ciphersuite: .Curve25519_SHA256_ChachaPoly, info: invite.info)
            let packet = try sender.encapsulatedKey + sender.seal(Data(text.utf8))
            let url = invite.response(dir)
            try packet.write(to: url, options: [.withoutOverwriting, .completeFileProtection])
            guard offer(dir, now) == invite else { try? FileManager.default.removeItem(at: url); return false }
            return true
        } catch { return false }
    }

    func take(_ id: UUID, _ now: Date) -> String? {
        guard let (invite, key) = pending, invite.id == id else { return nil }
        defer { cancel(id) }
        guard Self.offer(dir, now) == invite,
              let packet = try? Data(contentsOf: invite.response(dir)), (49...4144).contains(packet.count),
              var recipient = try? HPKE.Recipient(privateKey: key, ciphersuite: .Curve25519_SHA256_ChachaPoly,
                  info: invite.info, encapsulatedKey: Data(packet.prefix(32))),
              let bytes = try? recipient.open(Data(packet.dropFirst(32))),
              let text = String(data: bytes, encoding: .utf8), text.utf16.count <= 4000 else { return nil }
        return text
    }
}
