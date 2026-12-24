import Foundation

// Host check of InstallationInput.swift, never part of the app. Same cases as InstallationInputTest.java.
@main
enum InstallationInputCheck {
    static func main() {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        let scope = "\"t1\",\"u1\"", id = String(repeating: "c", count: 32), pub = "04" + String(repeating: "ab", count: 64)
        let installation = "6bdf77a9-e2f5-8ac0-806a-02fe6ab9e322"
        func uuid() -> String { UUID().uuidString.lowercased() }
        let kid = uuid(), hash = String(repeating: "0a", count: 32), run = "POST /pipelines/abc/run?x=1&y=%20"

        func call(_ operation: String, kind: String = "phone", of: String = installation, at: Double = now, hash: String = hash) -> String {
            "[\"braavo.caller\",1,\"ES256\",\"\(operation)\",\(scope),\"\(kind)\",\"\(of)\",\"\(kid)\",\"\(uuid())\",\(Int(at)),\"\(hash)\"]"
        }
        func enroll(device: String = id, of: String = installation, pub: String = pub, at: Double = now) -> String {
            "[\"braavo.phone-installation\",1,\"ES256\",\(scope),\"phone:\(device)\",\"key:\(id)\",\"\(of)\",\"\(kid)\",\"\(pub)\",\(Int(at))]"
        }
        func caller(_ s: String) -> Bool { InstallationInput.caller(s, scope: scope, installationId: installation, keyId: kid, now: now) }
        func own(_ s: String) -> Bool {
            InstallationInput.enrollment(s, scope: scope, installationId: installation, keyId: kid, publicKey: pub, now: now)
        }
        func approval(_ s: String) -> Bool { InstallationInput.approval(s, scope: scope, id: id, now: now) }
        func check(_ condition: Bool, _ what: String) { precondition(condition, what) }

        check(InstallationInput.installationId(scope: scope, publicKey: pub) == installation, "installation id")
        let good = call(run)
        check(caller(good) && !own(good) && !approval(good), "a caller statement")
        check(caller(call("media.generate", at: now - 30_000)), "media, 30 s old")
        for operation in ["GET /runs", "POST /auth/logout", "POST /device-pairing/x", "POST /executor/v1/enroll", "POST runs",
                          "media.grant", "POST /a\\\"b", "POST /a b", "POST /ä", "POST /" + String(repeating: "a", count: 1024)] {
            check(!caller(call(operation)), operation)
        }
        check(!caller(call(run, kind: "executor")), "computer")
        check(!caller(call(run, of: kid)), "other installation")
        check(!caller(call(run, at: now - 30_001)) && !caller(call(run, at: now + 5_001)), "time")
        check(!caller(call(run, hash: hash.uppercased())), "hash")
        check(!caller(good + "\n") && !caller(good.replacingOccurrences(of: "\"u1\"", with: "\"u2\""))
            && !caller(good.replacingOccurrences(of: "braavo.caller", with: "braavo.signed-stop")), "changed")

        let mine = enroll()
        check(own(mine) && approval(mine) && !caller(mine), "an enrollment")
        check(!own(enroll(of: kid)) && !approval(enroll(of: kid)), "not an installation id")
        check(!own(enroll(pub: "04" + String(repeating: "ac", count: 64))), "another public half")
        let other = String(repeating: "d", count: 32)
        check(!own(enroll(device: other)) && !approval(enroll(device: other)), "device and key differ")
        check(!own(enroll(at: now - 30_001)) && !approval(enroll(at: now + 5_001)), "time of an enrollment")
        check(!approval(mine.replacingOccurrences(of: "]", with: ",\"APPROVED\"]"))
            && !approval(mine.replacingOccurrences(of: "phone-installation", with: "signed-approval")), "no decision")

        func relay(_ s: String) -> Bool { InstallationInput.relay(s, installationId: installation, keyId: kid) }
        let agreement = String(repeating: "A", count: 43), session = "sess_" + uuid()
        let join = "braavo.relay.agreement.v1\nphone.\(installation).\(kid)\n\(agreement)\n\(session)\n30900000"
        check(relay(join) && !caller(join) && !own(join) && !approval(join), "a sealed session")
        check(!relay(good) && !relay(mine), "nothing else as a sealed session")
        for (from, to) in [("30900000", "30900000\n"), ("braavo", " braavo"), (".v1", ".v2"), (installation, kid), ("phone.", "device."), ("." + kid, "." + uuid()),
                           (agreement, agreement + "A"), ("sess_", "x_"), ("30900000", "0"), ("30900000", "030900000"), ("\n", "\r\n"), (session, session + "\nx")] {
            check(!relay(join.replacingOccurrences(of: from, with: to)), "changed: \(from)")
        }
        check(!relay(""), "empty")
        print("installation-input passed")
    }
}
