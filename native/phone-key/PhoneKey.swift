import Foundation
import CryptoKit
import LocalAuthentication
import Security
import UIKit

// One volatile Secure Enclave reference for this phone session only.
@objc(BraavoPhoneKey)
final class PhoneKey: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private var key: SecureEnclave.P256.Signing.PrivateKey?
    private var context: LAContext?
    private var id = ""
    private var scope = ""
    private var challenge: String?
    private var intent: String?
    private var finished = false

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(background),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    @objc private func background() {
        if context != nil { close(id) }
    }

    @objc func open(_ ticket: String, tenant: String, user: String, result: @escaping ([Any]) -> Void) {
        guard key == nil, SecureEnclave.isAvailable,
              ticket.wholeMatch(of: #/[a-f0-9]{32}/#) != nil,
              [tenant, user].allSatisfy({ $0.wholeMatch(of: #/[A-Za-z0-9_:-]{1,200}/#) != nil }),
              let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                  [.privateKeyUsage, .biometryCurrentSet], nil),
              let generated = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: acl)
        else { result([NSNull()]); return }
        key = generated
        id = ticket
        scope = "\"\(tenant)\",\"\(user)\""
        finished = false
        challenge = nil
        intent = nil
        result([generated.publicKey.x963Representation.map { String(format: "%02x", $0) }.joined()])
    }

    @objc func sign(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active, ticket == id, let key, context == nil, input.utf8.count <= 1152 else {
            result([NSNull()]); return
        }
        let binding = "\"phone:\(id)\",\"key:\(id)\""
        let fields = input.components(separatedBy: "\"")
        if finished {
            let prefix = "[\"braavo.signed-approval\",1,\"ES256\",\(scope),\(binding),"
            // pr16_: a step review. pex_: the server's own approval run of one computer step or site permission.
            guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/"[A-Za-z0-9_:-]{1,200}","(?:pr16|pex)_[0-9a-f-]{36}","p16_[0-9a-f-]{36}","[0-9a-f-]{36}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]/#) != nil else {
                result([NSNull()]); return
            }
        } else if let intent, fields.count == 15,
           [fields[11], fields[13]].allSatisfy({ $0.wholeMatch(of: #/[a-f0-9]{64}/#) != nil }),
           input == "[\"braavo.push-destination\",1,\"ES256\",\"\(intent)\",\(binding),\"\(fields[11])\",\"\(fields[13])\"]" {
            self.intent = nil
        } else if let challenge {
            guard input == "[\"braavo.device-pairing\",1,\"ES256\",\(scope),\"\(challenge)\",\(binding),true]" else {
                result([NSNull()]); return
            }
            finished = true
        } else {
            let parts = input.components(separatedBy: "\"")
            let hash = SHA256.hash(data: key.publicKey.x963Representation).map { String(format: "%02x", $0) }.joined()
            guard parts.count == 15, [parts[5], parts[7]].allSatisfy({ $0.wholeMatch(of: #/[a-f0-9]{64}/#) != nil }),
                  input == "[\"braavo.device-possession\",1,\"ES256\",\"\(parts[5])\",\"\(parts[7])\",\(binding),\"\(hash)\"]"
            else { result([NSNull()]); return }
            challenge = parts[7]
            intent = parts[5]
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // KOD-07: a dedicated enrolled-key operation for the #638 artifact-review.v1
    // payload only. sign keeps its own pr16_ or pex_ run with a p16_ approval; neither accepts the other.
    // Pattern matches lib/artifactSigner.ts byte for byte.
    @objc func signArtifact(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active, finished, ticket == id, let key, context == nil,
              input.utf8.count <= 1152 else { result([NSNull()]); return }
        let prefix = "[\"braavo.signed-approval\",1,\"ES256\",\(scope),\"phone:\(id)\",\"key:\(id)\","
        guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/"[A-Za-z0-9_:-]{1,200}","(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]/#) != nil else {
            result([NSNull()]); return
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // KOD-07 version 2: a dedicated enrolled-key operation for a rejection with the SHA-256 of its words only.
    // No other operation accepts it and it accepts nothing else, no version 1 either.
    // Pattern matches artifactWordsTail in lib/artifactSigner.ts byte for byte.
    @objc func signArtifactWords(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active, finished, ticket == id, let key, context == nil,
              input.utf8.count <= 1219 else { result([NSNull()]); return }
        let prefix = "[\"braavo.signed-approval\",2,\"ES256\",\(scope),\"phone:\(id)\",\"key:\(id)\","
        guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/"[A-Za-z0-9_:-]{1,200}","(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"REJECTED","[a-f0-9]{64}"\]/#) != nil else {
            result([NSNull()]); return
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // EKP-08: a dedicated enrolled-key operation for one ordered review of a workflow step.
    // No other operation accepts it and it accepts nothing else.
    // Pattern matches lib/orderedSigner.ts byte for byte.
    @objc func signOrdered(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active, finished, ticket == id, let key, context == nil,
              input.utf8.count <= 1152 else { result([NSNull()]); return }
        let prefix = "[\"braavo.signed-approval\",1,\"ES256\",\(scope),\"phone:\(id)\",\"key:\(id)\","
        guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/"[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_:-]{1,200}","ordered-review:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","step:(?:0|[1-9][0-9]{0,3}):(?:0|[1-9][0-9]{0,3})","v1:[a-f0-9]{64}","[a-f0-9]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]/#) != nil else {
            result([NSNull()]); return
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // MOB-12: a dedicated enrolled-key operation for braavo.watch-enrollment v1 only: it lets one
    // Watch key decide for this account. No other operation accepts it and it accepts no decision.
    // Pattern matches lib/watchEnrollment.ts byte for byte.
    @objc func signWatch(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        // Not in front: nothing was asked, so false, which retires nothing.
        if ticket == id, UIApplication.shared.applicationState != .active { result([false]); return }
        guard finished, ticket == id, let key, context == nil,
              input.utf8.count <= 1152, input.utf8.allSatisfy({ $0 < 128 }),
              let expires = Double(input.dropLast().suffix(13)) else { result([NSNull()]); return }
        let now = Date().timeIntervalSince1970 * 1000
        let prefix = "[\"braavo.watch-enrollment\",1,\"ES256\",\(scope),\"phone:\(id)\",\"key:\(id)\","
        guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/"watch:[a-f0-9]{32}","wkey:[a-f0-9]{32}","04[0-9a-f]{128}",[1-9][0-9]{3,6},[1-9][0-9]{12}\]/#) != nil,
              expires > now, expires <= now + 120_000 else {
            result([NSNull()]); return
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // AJS-08 b: a dedicated enrolled-key operation for braavo.signed-stop v1 only.
    // No other operation accepts it and it accepts no decision.
    // Pattern matches lib/stopSigner.ts byte for byte.
    @objc func signStop(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        // Not in front (Control Center, a call): nothing was asked, so false, which retires nothing.
        if ticket == id, UIApplication.shared.applicationState != .active { result([false]); return }
        guard finished, ticket == id, let key, context == nil,
              input.utf8.count <= 1152, input.utf8.allSatisfy({ $0 < 128 }),
              let expires = Double(input.dropLast().suffix(13)) else { result([NSNull()]); return }
        let now = Date().timeIntervalSince1970 * 1000
        let prefix = "[\"braavo.signed-stop\",1,\"ES256\",\(scope),\"phone:\(id)\",\"key:\(id)\","
        guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/"[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12}\]/#) != nil,
              expires > now, expires <= now + 120_000 else {
            result([NSNull()]); return
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // ONY-15: a dedicated enrolled-key operation for the agreement statement of a sealed relay session only.
    // No other operation accepts it: every other input starts with "[".
    // Pattern matches lib/relaySigner.ts byte for byte.
    @objc func signRelay(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        // Not in front: nothing was asked, so false, which retires nothing.
        if ticket == id, UIApplication.shared.applicationState != .active { result([false]); return }
        guard finished, ticket == id, let key, context == nil,
              input.utf8.count <= 1152, input.utf8.allSatisfy({ $0 < 128 && $0 != 13 }) else { result([NSNull()]); return }
        let prefix = "braavo.relay.agreement.v1\ndevice.phone:\(id).key:\(id)\n"
        guard input.hasPrefix(prefix), input.dropFirst(prefix.count).wholeMatch(of: #/[A-Za-z0-9_-]{43}\nsess_[A-Za-z0-9_-]{1,64}\n[1-9][0-9]{0,9}/#) != nil else {
            result([NSNull()]); return
        }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    // EK1-06: a dedicated enrolled-key operation that vouches for the lasting key of this phone.
    // No other operation accepts that text and it accepts no other (InstallationInput).
    @objc func signInstallation(_ ticket: String, input: String, title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        // Not in front: nothing was asked, as for signStop.
        if ticket == id, UIApplication.shared.applicationState != .active { result([false]); return }
        guard finished, ticket == id, let key, context == nil,
              InstallationInput.approval(input, scope: scope, id: id, now: Date().timeIntervalSince1970 * 1000)
        else { result([NSNull()]); return }
        authorize(ticket, key: key, input: input, title: title, cancel: cancel, result: result)
    }

    private func authorize(_ ticket: String, key: SecureEnclave.P256.Signing.PrivateKey, input: String,
                           title: String, cancel: String, result: @escaping ([Any]) -> Void) {
        let auth = LAContext()
        auth.localizedReason = title
        auth.localizedCancelTitle = cancel
        auth.localizedFallbackTitle = ""
        context = auth
        DispatchQueue.global(qos: .userInitiated).async {
            // The opaque enclave reference never crosses the native boundary.
            let fresh = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: key.dataRepresentation,
                                                                  authenticationContext: auth)
            let signature = try? fresh?.signature(for: Data(input.utf8))
            DispatchQueue.main.async {
                defer { auth.invalidate() }
                guard self.context === auth, let signature else {
                    self.close(ticket)
                    result([NSNull()])
                    return
                }
                self.context = nil
                result([signature.rawRepresentation.base64EncodedString()
                    .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
                    .replacingOccurrences(of: "=", with: "")])
            }
        }
    }

    @objc func close(_ ticket: String) {
        guard ticket == id else { return }
        context?.invalidate()
        context = nil
        key = nil
        id = ""
        scope = ""
        challenge = nil
        intent = nil
    }
}
