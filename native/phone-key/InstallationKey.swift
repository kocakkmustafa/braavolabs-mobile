import Foundation
import CryptoKit
import Security

// EK1-06: one lasting Secure Enclave key per API address, tenant and user. It asks for no fingerprint, works only
// while this phone is unlocked and signs only what InstallationInput allows.
// Answers: a value, null (none, or refused), false (the store could not be read or changed).
@objc(BraavoInstallationKey)
final class InstallationKey: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc let methodQueue = DispatchQueue(label: "braavo.installation")

    private struct Account {
        let name: String, scope: String
        init?(_ api: String, _ tenant: String, _ user: String) {
            guard api.wholeMatch(of: #/https?:\/\/[A-Za-z0-9.:\/_-]{1,300}/#) != nil,
                  [tenant, user].allSatisfy({ $0.wholeMatch(of: #/[A-Za-z0-9_:-]{1,200}/#) != nil }) else { return nil }
            scope = "\"\(tenant)\",\"\(user)\""
            name = InstallationInput.sha256("[\"\(api)\",\(scope)]")
        }
        var query: [CFString: Any] {
            [kSecClass: kSecClassGenericPassword, kSecAttrService: "braavo.installation.v1", kSecAttrAccount: name,
             kSecAttrSynchronizable: false]
        }
        // The keychain outlives a deleted app, this mark does not: without it the key counts as gone.
        var mark: String { "braavo.installation.v1." + name }
    }

    private enum Stored {
        case none, unreadable
        case found(keyId: String, key: SecureEnclave.P256.Signing.PrivateKey)
    }

    private func load(_ account: Account) -> Stored {
        var query = account.query
        query[kSecReturnData] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return .none }
        // The key id (36 characters), then the opaque enclave reference.
        guard status == errSecSuccess, let data = item as? Data, data.count > 36,
              let keyId = String(data: data.prefix(36), encoding: .utf8) else { return .unreadable }
        guard UserDefaults.standard.string(forKey: account.mark) == keyId else { return delete(account) ? .none : .unreadable }
        guard let key = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: Data(data.dropFirst(36)))
        else { return .unreadable }
        return .found(keyId: keyId, key: key)
    }

    private func delete(_ account: Account) -> Bool {
        let status = SecItemDelete(account.query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { return false }
        UserDefaults.standard.removeObject(forKey: account.mark)
        return true
    }

    private func hex(_ key: SecureEnclave.P256.Signing.PrivateKey) -> String {
        key.publicKey.x963Representation.map { String(format: "%02x", $0) }.joined()
    }

    @objc func read(_ api: String, tenant: String, user: String, result: @escaping ([Any]) -> Void) {
        guard let account = Account(api, tenant, user) else { result([false]); return }
        switch load(account) {
        case .none: result([NSNull()])
        case .unreadable: result([false])
        case .found(let keyId, let key): result([keyId + "." + hex(key)])
        }
    }

    // Never replaces a key: the app removes the old one first.
    @objc func create(_ api: String, tenant: String, user: String, keyId: String, result: @escaping ([Any]) -> Void) {
        guard let account = Account(api, tenant, user), case .none = load(account), SecureEnclave.isAvailable,
              keyId.wholeMatch(of: #/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/#) != nil,
              let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage], nil),
              let key = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: acl) else { result([NSNull()]); return }
        var item = account.query
        item[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        item[kSecValueData] = Data(keyId.utf8) + key.dataRepresentation
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { result([NSNull()]); return }
        UserDefaults.standard.set(keyId, forKey: account.mark)
        result([hex(key)])
    }

    @objc func sign(_ api: String, tenant: String, user: String, input: String, result: @escaping ([Any]) -> Void) {
        guard let account = Account(api, tenant, user), case .found(let keyId, let key) = load(account)
        else { result([NSNull()]); return }
        let publicKey = hex(key), now = Date().timeIntervalSince1970 * 1000
        let installationId = InstallationInput.installationId(scope: account.scope, publicKey: publicKey)
        guard InstallationInput.caller(input, scope: account.scope, installationId: installationId, keyId: keyId, now: now)
                || InstallationInput.enrollment(input, scope: account.scope, installationId: installationId, keyId: keyId,
                                                publicKey: publicKey, now: now)
                || InstallationInput.relay(input, installationId: installationId, keyId: keyId),
              let signature = try? key.signature(for: Data(input.utf8)) else { result([NSNull()]); return }
        result([signature.rawRepresentation.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")])
    }

    // true: no key is left. Without the stored reference nobody can use the enclave key again.
    @objc func remove(_ api: String, tenant: String, user: String, result: @escaping ([Any]) -> Void) {
        guard let account = Account(api, tenant, user) else { result([false]); return }
        result([delete(account)])
    }
}
