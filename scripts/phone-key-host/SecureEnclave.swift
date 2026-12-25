// A software key in the place of the Secure Enclave, so that scripts/check-phone-key.swift can run PhoneKey.swift on a Mac.
// It is compiled into the check itself, where this name comes before CryptoKit's. Never part of the app.
import CryptoKit
import Foundation
import LocalAuthentication
import Security

enum SecureEnclave {
    static var isAvailable = true
    enum P256 { enum Signing {
        final class PrivateKey {
            struct Refused: Error {}
            /// What the person does at the question of the phone.
            static var refuses = false
            static var asked = 0
            /// While it is held, the question stands open.
            static let question = NSLock()
            private let key: CryptoKit.P256.Signing.PrivateKey
            private let context: LAContext?
            init(accessControl: SecAccessControl) throws { key = .init(); context = nil }
            init(dataRepresentation: Data, authenticationContext: LAContext?) throws {
                key = try .init(rawRepresentation: dataRepresentation)
                context = authenticationContext
            }
            var dataRepresentation: Data { key.rawRepresentation }
            var publicKey: CryptoKit.P256.Signing.PublicKey { key.publicKey }
            func signature(for data: Data) throws -> CryptoKit.P256.Signing.ECDSASignature {
                Self.asked += 1
                Self.question.lock()
                defer { Self.question.unlock() }
                if Self.refuses || context == nil { throw Refused() }
                return try key.signature(for: data)
            }
        }
    } }
}
