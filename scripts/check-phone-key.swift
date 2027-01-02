// Synthetic host test of the real PhoneKey.swift with a software key (phone-key-host): the order of the enrolment, that
// each operation signs its own text and no other, and what ends the key. lib/swiftHost.test.ts builds it on a Mac.
import CryptoKit
import Foundation
import UIKit

@main
struct CheckPhoneKey {
    typealias Sign = (String, String, String, String, @escaping ([Any]) -> Void) -> Void
    typealias Hardware = SecureEnclave.P256.Signing.PrivateKey
    static let app = UIApplication.shared
    static let ticket = String(repeating: "c", count: 32), other = String(repeating: "d", count: 32)
    static let hash = String(repeating: "0a", count: 32), nonce = String(repeating: "a", count: 32) // fits every pattern
    static let scope = "\"t_1\",\"u_1\"", own = "\"phone:\(ticket)\",\"key:\(ticket)\""
    static let intent = String(repeating: "1", count: 64), challenge = String(repeating: "2", count: 64)
    static var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    static func uuid(_ version: String = "4") -> String {
        var text = Array(UUID().uuidString.lowercased())
        text[14] = Character(version)
        return String(text)
    }
    static func wait(_ what: () -> Bool) {
        let end = Date().addingTimeInterval(5)
        while !what() { precondition(Date() < end); RunLoop.main.run(until: Date().addingTimeInterval(0.002)) }
    }
    static func ask(_ sign: Sign, _ input: String, ticket: String = ticket) -> Any {
        var answer: Any?
        sign(ticket, input, "Title", "Cancel") { precondition(answer == nil && $0.count == 1); answer = $0[0] }
        wait { answer != nil }
        return answer!
    }
    static func open(_ phone: PhoneKey, ticket: String = ticket, tenant: String = "t_1", user: String = "u_1") -> String? {
        var answer: [Any] = []
        phone.open(ticket, tenant: tenant, user: user) { answer = $0 }
        return answer[0] as? String
    }
    static func valid(_ answer: Any, _ input: String, _ publicKey: String) -> Bool {
        guard let text = answer as? String, text.count == 86 else { return false }
        let raw = Data(base64Encoded: text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + "==")!
        let bytes = stride(from: 0, to: publicKey.count, by: 2).map { i -> UInt8 in
            let at = publicKey.index(publicKey.startIndex, offsetBy: i)
            return UInt8(publicKey[at..<publicKey.index(at, offsetBy: 2)], radix: 16)!
        }
        return try! P256.Signing.PublicKey(x963Representation: bytes)
            .isValidSignature(.init(rawRepresentation: raw), for: Data(input.utf8))
    }
    static func possession(_ publicKey: String) -> String {
        let bytes = stride(from: 0, to: publicKey.count, by: 2).map { i -> UInt8 in
            let at = publicKey.index(publicKey.startIndex, offsetBy: i)
            return UInt8(publicKey[at..<publicKey.index(at, offsetBy: 2)], radix: 16)!
        }
        let digest = SHA256.hash(data: Data(bytes)).map { String(format: "%02x", $0) }.joined()
        return "[\"braavo.device-possession\",1,\"ES256\",\"\(intent)\",\"\(challenge)\",\(own),\"\(digest)\"]"
    }
    static let destination = "[\"braavo.push-destination\",1,\"ES256\",\"\(intent)\",\(own),\"\(hash)\",\"\(hash)\"]"
    static let pairing = "[\"braavo.device-pairing\",1,\"ES256\",\(scope),\"\(challenge)\",\(own),true]"

    static func enrolled() -> (PhoneKey, String) {
        let phone = PhoneKey(), key = open(phone)!
        for text in [possession(key), pairing] { precondition(valid(ask(phone.sign, text), text, key)) }
        return (phone, key)
    }

    static func main() {
        // The key opens once, for whole names only, and only with the hardware.
        let first = PhoneKey()
        for wrong in ["", "C" + ticket.dropFirst(), ticket + "c"] { precondition(open(first, ticket: wrong) == nil) }
        precondition(open(first, tenant: "t\",\"u") == nil && open(first, user: "") == nil)
        SecureEnclave.isAvailable = false
        precondition(open(first) == nil)
        SecureEnclave.isAvailable = true
        let key = open(first)!
        precondition(key.count == 130 && open(first, ticket: other) == nil)

        // The enrolment: possession, then the push destination at most once, then the pairing for that challenge.
        let operations: [(String, (PhoneKey) -> Sign)] = [
            ("sign", { $0.sign }), ("signArtifact", { $0.signArtifact }), ("signArtifactWords", { $0.signArtifactWords }), ("signOrdered", { $0.signOrdered }), ("signWatch", { $0.signWatch }),
            ("signStop", { $0.signStop }), ("signRelay", { $0.signRelay }), ("signInstallation", { $0.signInstallation }),
        ]
        func head(_ name: String, _ who: String = scope, _ device: String = own) -> String { "[\"braavo.\(name)\",1,\"ES256\",\(who),\(device)," }
        func texts(_ time: Int64 = now + 60_000, _ who: String = scope, _ device: String = own) -> [String: [String]] { [
            "sign": ["pr16", "pex"].map { head("signed-approval", who, device) + "\"a_1\",\"\($0)_\(uuid())\",\"p16_\(uuid())\",\"\(uuid())\",\"v1:\(hash)\",\"\(nonce)\",\(time),\"APPROVED\"]" },
            "signArtifact": [head("signed-approval", who, device) + "\"a_1\",\"run_1\",\"\(uuid())\",\"\(uuid())\",\"v1:\(hash)\",\"\(nonce)\",\(time),\"REJECTED\"]"],
            "signArtifactWords": [head("signed-approval", who, device).replacingOccurrences(of: ",1,", with: ",2,") + "\"a_1\",\"run_1\",\"\(uuid())\",\"\(uuid())\",\"v1:\(hash)\",\"\(nonce)\",\(time),\"REJECTED\",\"\(hash)\"]"],
            "signOrdered": [head("signed-approval", who, device) + "\"a_1\",\"run_1\",\"ordered-review:\(uuid())\",\"step:0:12\",\"v1:\(hash)\",\"\(String(repeating: "a", count: 32))\",\(time),\"APPROVED\"]"],
            "signWatch": [head("watch-enrollment", who, device) + "\"watch:\(ticket)\",\"wkey:\(ticket)\",\"04\(hash)\(hash)\",2000,\(time)]"],
            "signStop": [head("signed-stop", who, device) + "\"run_1\",\"a_1\",\"n_1\",\"\(nonce)\",\(time)]"],
            "signRelay": ["braavo.relay.agreement.v1\ndevice." + device.replacingOccurrences(of: "\",\"", with: ".").replacingOccurrences(of: "\"", with: "") + "\n\(String(repeating: "A", count: 43))\nsess_1\n30900000"],
            "signInstallation": [head("phone-installation", who, device) + "\"\(uuid("8"))\",\"\(uuid())\",\"04\(hash)\(hash)\",\(min(time, now))]"],
        ] }
        for (name, texts) in texts() { for (_, operation) in operations { for text in texts {
            precondition(ask(operation(first), text) is NSNull, "\(name) before the enrolment")
        } } }
        precondition(ask(first.sign, pairing) is NSNull && ask(first.sign, destination) is NSNull)
        let owned = possession(key)
        precondition(ask(first.sign, owned.replacingOccurrences(of: ticket, with: other)) is NSNull)
        precondition(ask(first.sign, owned, ticket: other) is NSNull)
        precondition(Hardware.asked == 0) // the person was asked for nothing so far
        precondition(valid(ask(first.sign, owned), owned, key))
        precondition(ask(first.sign, pairing.replacingOccurrences(of: challenge, with: hash)) is NSNull)
        precondition(ask(first.sign, destination.replacingOccurrences(of: intent, with: hash)) is NSNull)
        precondition(valid(ask(first.sign, destination), destination, key) && ask(first.sign, destination) is NSNull)
        precondition(valid(ask(first.sign, pairing), pairing, key))
        precondition(ask(first.sign, pairing) is NSNull && ask(first.sign, owned) is NSNull)

        // Each operation signs its own text and none of the others.
        let asked = Hardware.asked
        for (kind, own) in texts() { for (name, operation) in operations { for text in own {
            let answer = ask(operation(first), text)
            precondition(kind == name ? valid(answer, text, key) : answer is NSNull, "\(name) with a text of \(kind)")
        } } }
        precondition(Hardware.asked == asked + 9)
        // Nothing changed, added or made for somebody else.
        for (name, operation) in operations {
            for text in texts()[name]! {
                for changed in [text + "\n", " " + text, text + text, text.replacingOccurrences(of: "ES256", with: "none") + "x",
                                text.replacingOccurrences(of: "APPROVED", with: "MAYBE") + (text.contains("APPROVED") ? "" : "]"),
                                text.replacingOccurrences(of: "a_1", with: "ä_1") + (text.contains("a_1") ? "" : "ä")] {
                    precondition(ask(operation(first), changed) is NSNull, "\(name) changed")
                }
                // The relay's text ends in a number, which may be a shorter one.
                if name != "signRelay" { precondition(ask(operation(first), String(text.dropLast())) is NSNull) }
                precondition(ask(operation(first), text, ticket: other) is NSNull)
            }
            for text in texts(now + 60_000, "\"t_1\",\"u_2\"")[name]! where name != "signRelay" { precondition(ask(operation(first), text) is NSNull) }
            for text in texts(now + 60_000, scope, "\"phone:\(other)\",\"key:\(other)\"")[name]! { precondition(ask(operation(first), text) is NSNull) }
        }
        // What carries its own end is not signed after it, nor for more than two minutes ahead.
        for (name, operation) in operations where ["signWatch", "signStop"].contains(name) {
            for time in [now - 1, now + 125_000] { precondition(ask(operation(first), texts(time)[name]![0]) is NSNull, name) }
        }
        precondition(ask(first.signInstallation, texts(now - 35_000)["signInstallation"]![0]) is NSNull)

        // Not in front: nobody is asked. Where the answer would end the key's session it is false, not null.
        app.applicationState = .background
        for (name, operation) in operations {
            let answer = ask(operation(first), texts()[name]![0])
            precondition(["signWatch", "signStop", "signRelay", "signInstallation"].contains(name) ? answer as? Bool == false : answer is NSNull, name)
        }
        app.applicationState = .active
        precondition(Hardware.asked == asked + 9)

        // One question at a time; leaving the app while it stands open ends the key, and a late yes signs nothing.
        let stop = texts()["signStop"]![0]
        Hardware.question.lock()
        var late: Any?
        first.signStop(ticket, input: stop, title: "Title", cancel: "Cancel") { late = $0[0] }
        precondition(ask(first.signStop, stop) is NSNull)
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        Hardware.question.unlock()
        wait { late != nil }
        precondition(late is NSNull && ask(first.signStop, stop) is NSNull)

        // Leaving the app without a question keeps the key; a refusal by the person ends it.
        let (second, secondKey) = enrolled()
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        precondition(valid(ask(second.signStop, stop), stop, secondKey))
        Hardware.refuses = true
        precondition(ask(second.signStop, stop) is NSNull)
        Hardware.refuses = false
        precondition(ask(second.signStop, stop) is NSNull)
        // After that a new key starts from the beginning: nothing is enrolled.
        precondition(open(second) != nil && ask(second.signStop, stop) is NSNull && ask(second.sign, pairing) is NSNull)

        // Closing takes the key's own name.
        let (third, thirdKey) = enrolled()
        third.close(other)
        precondition(valid(ask(third.signStop, stop), stop, thirdKey))
        third.close(ticket)
        precondition(ask(third.signStop, stop) is NSNull)
        print("phone key: ok")
    }
}
