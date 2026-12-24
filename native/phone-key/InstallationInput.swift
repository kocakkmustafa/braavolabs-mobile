import Foundation
import CryptoKit

// EK1-06, ONY-15: the three texts of the lasting installation key, and the one the paired key approves for it.
// Same patterns as lib/callerStatement.ts, lib/relaySigner.ts and InstallationInput.java (checked by test).
enum InstallationInput {
    // scope: "tenant","user" with the quotes, both already checked.
    static func caller(_ input: String, scope: String, installationId: String, keyId: String, now: Double) -> Bool {
        let middle = ",\(scope),\"phone\",\"\(installationId)\",\"\(keyId)\","
        guard plain(input), let at = input.range(of: "\"" + middle) else { return false }
        let head = input[..<at.lowerBound], tail = input[at.upperBound...]
        return head.wholeMatch(of: #/\["braavo\.caller",1,"ES256","(?:media\.generate|(?:POST|PUT|PATCH|DELETE) (?!\/auth\/|\/device-pairing\/|\/executor\/v1\/)\/[A-Za-z0-9._~!$&()*+,;=:@%\/?-]{0,1023})/#) != nil
            && tail.wholeMatch(of: #/"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",[1-9][0-9]{12},"[0-9a-f]{64}"\]/#) != nil
            && fresh(tail.dropFirst(39).prefix(13), now)
    }

    static func enrollment(_ input: String, scope: String, installationId: String, keyId: String, publicKey: String, now: Double) -> Bool {
        let prefix = prefix(scope)
        guard plain(input), input.hasPrefix(prefix),
              let own = input.range(of: "\"\(installationId)\",\"\(keyId)\",\"\(publicKey)\",") else { return false }
        return input[..<own.lowerBound].dropFirst(prefix.count).wholeMatch(of: #/"phone:([0-9a-f]{32})","key:\1",/#) != nil
            && input[own.upperBound...].wholeMatch(of: #/[1-9][0-9]{12}\]/#) != nil
            && fresh(input.dropLast().suffix(13), now)
    }

    // The agreement statement of a sealed relay session, only for this key's own id. It starts with a word, never with "[".
    static func relay(_ input: String, installationId: String, keyId: String) -> Bool {
        let prefix = "braavo.relay.agreement.v1\nphone.\(installationId).\(keyId)\n"
        return input.utf8.count <= 1152 && plain(input) && input.hasPrefix(prefix)
            && input.dropFirst(prefix.count).wholeMatch(of: #/[A-Za-z0-9_-]{43}\nsess_[A-Za-z0-9_-]{1,64}\n[1-9][0-9]{0,9}/#) != nil
    }

    static func approval(_ input: String, scope: String, id: String, now: Double) -> Bool {
        let prefix = prefix(scope) + "\"phone:\(id)\",\"key:\(id)\","
        return plain(input) && input.hasPrefix(prefix)
            && input.dropFirst(prefix.count).wholeMatch(of: #/"[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","04[0-9a-f]{128}",[1-9][0-9]{12}\]/#) != nil
            && fresh(input.dropLast().suffix(13), now)
    }

    static func installationId(scope: String, publicKey: String) -> String {
        let hex = Array(sha256("[\"braavo.phone-installation\",1,\"id\",\(scope),\"\(publicKey)\"]"))
        let part = { (from: Int, to: Int) in String(hex[from..<to]) }
        let variant = Array("89ab")[(hex[16].hexDigitValue ?? 0) & 3]
        return "\(part(0, 8))-\(part(8, 12))-8\(part(13, 16))-\(variant)\(part(17, 20))-\(part(20, 32))"
    }

    static func sha256(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private static func prefix(_ scope: String) -> String { "[\"braavo.phone-installation\",1,\"ES256\",\(scope)," }

    private static func plain(_ input: String) -> Bool { input.utf8.count <= 2048 && input.utf8.allSatisfy { $0 < 128 } }

    private static func fresh(_ at: Substring, _ now: Double) -> Bool {
        guard let time = Double(at) else { return false }
        return time >= now - 30_000 && time <= now + 5_000
    }
}
