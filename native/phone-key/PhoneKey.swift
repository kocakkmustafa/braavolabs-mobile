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
        guard UIApplication.shared.applicationState == .active, ticket == id, let key, !finished, context == nil, input.utf8.count <= 768 else {
            result([NSNull()]); return
        }
        let binding = "\"phone:\(id)\",\"key:\(id)\""
        let fields = input.components(separatedBy: "\"")
        if let intent, fields.count == 15,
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
