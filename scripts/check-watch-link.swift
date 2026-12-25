// Synthetic host test of the Watch desk (native/watch-status/WatchLink.swift); a software key stands in for the enclave.
// swiftc -parse-as-library native/watch-status/WatchDecision.swift native/watch-status/WatchLink.swift scripts/check-watch-link.swift -o /tmp/x && /tmp/x
import Foundation
import CryptoKit

@main
struct CheckWatchLink {
    static let now: Int64 = 1_800_000_000_000
    static let approval = "p16_11111111-2222-4333-8444-555555555555"
    static var software = P256.Signing.PrivateKey()
    static var denied = false

    static func desk() -> WatchDesk {
        WatchDesk(open: { tenant, user, device, key in
            software = P256.Signing.PrivateKey()
            let signing = software
            return WatchDecisionKey(tenant: tenant, user: user, device: device, key: key, publicKey: signing.publicKey.x963Representation) {
                struct Denied: Error {}
                if denied { throw Denied() }
                return try signing.signature(for: $0).rawRepresentation
            }
        }, nowMs: { now }, work: { $0() }, back: { $0() })
    }
    static func ask(_ desk: WatchDesk, _ message: [String: Any], at: ContinuousClock.Instant = .now) -> [String: Any] {
        var answers: [Data] = []
        desk.receive(WatchDesk.head + (try! JSONSerialization.data(withJSONObject: message)), now: at) { answers.append($0) }
        precondition(answers.count == 1)
        return try! JSONSerialization.jsonObject(with: answers[0]) as! [String: Any]
    }
    static let enroll: [String: Any] = ["kind": "enroll", "tenant": "t_1", "user": "u_1", "phoneDevice": "phone:" + String(repeating: "a", count: 32),
        "phoneKey": "key:" + String(repeating: "b", count: 32), "expiresAtMs": now + 90_000]
    static var round: Int64 = 1
    static func offer(_ approve: Bool = false, whole: Bool = true, id: String = approval, text: String = "Synthetic review") -> [String: Any] {
        ["kind": "offer", "round": round, "approvalId": id, "text": text, "whole": whole, "canApprove": approve]
    }
    static func input(_ watch: [String: Any], _ decision: String, id: String = approval) -> String {
        WatchDecision.prefix(tenant: "t_1", user: "u_1", device: watch["device"] as! String, key: watch["key"] as! String)! +
            "\"wg1_\(UUID().uuidString.lowercased())\",\"\(id)\",\"v1:" + String(repeating: "c", count: 64) + "\",\"" +
            String(repeating: "N", count: 32) + "\",\(now + 60_000),\"\(decision)\"]"
    }
    static func ok(_ answer: [String: Any]) -> Bool { answer["ok"] as? Bool == true }
    static func result(_ status: String, id: String = approval) -> [String: Any] { ["kind": "result", "round": round, "approvalId": id, "status": status] }

    static func main() {
        // Nothing before an enrolment; foreign, broken and unknown messages are refused.
        let desk = desk()
        precondition(!ok(ask(desk, offer())) && desk.state == .idle)
        var foreign: Data?
        desk.receive(Data("other".utf8)) { foreign = $0 }
        precondition(foreign != nil && !WatchDesk.owns(Data("other".utf8)))
        precondition(!ok(ask(desk, ["kind": "approve"])))
        for change in [["expiresAtMs": now], ["expiresAtMs": now + 120_001], ["tenant": "KEY:t"], ["phoneDevice": "watch:x"]] as [[String: Any]] {
            precondition(ask(desk, enroll.merging(change) { $1 })["signature"] == nil)
        }
        let watch = ask(desk, enroll)
        precondition(Set(watch.keys) == ["device", "key", "publicKey", "signature"])
        precondition((watch["publicKey"] as! String).count == 130 && (watch["signature"] as! String).count == 86)

        // No signature without a tap. An offer that hides part of the text can never be approved.
        precondition(ok(ask(desk, offer())) && desk.state == .offered)
        precondition(ask(desk, ["kind": "sign", "round": round, "input": input(watch, "REJECTED")])["signature"] == nil)
        precondition(!ok(ask(desk, offer(true, whole: false))))
        precondition(desk.choose(.approved) == nil && desk.state == .offered)
        precondition(ok(ask(desk, offer(text: "Synthetic review, repeated"))) && desk.offer?.text == "Synthetic review, repeated")

        // One tap, one signature, only for this approval and this choice.
        let tap = desk.choose(.rejected)!
        let sent = try! JSONSerialization.jsonObject(with: tap.dropFirst(WatchDesk.head.count)) as! [String: Any]
        precondition(sent as NSDictionary == ["kind": "tap", "round": 1, "approvalId": approval, "decision": "REJECTED"] as NSDictionary)
        precondition(desk.state == .sending && desk.choose(.rejected) == nil)
        precondition(ok(ask(desk, offer())) && desk.state == .sending) // a repeat on its way does not undo the tap
        desk.rest()
        precondition(desk.state == .sending)
        let signature = ask(desk, ["kind": "sign", "round": round, "input": input(watch, "REJECTED")])["signature"] as! String
        precondition(signature.count == 86)
        precondition(ask(desk, ["kind": "sign", "round": round, "input": input(watch, "REJECTED")])["signature"] == nil)
        desk.notTaken() // a lost reply to the tap: the iPhone did take it
        precondition(desk.state == .sending)
        precondition(!ok(ask(desk, result("REJECTED", id: "p16_other"))) && desk.state == .sending)
        precondition(ok(ask(desk, result("REJECTED"))) && desk.state == .rejected && desk.offer == nil)
        precondition(!ok(ask(desk, result("APPROVED"))) && desk.state == .rejected)

        // A grant for the other choice or another approval gets no signature, and spends the tap.
        for bad in [input(watch, "APPROVED"), input(watch, "REJECTED", id: "p16_21111111-2222-4333-8444-555555555555")] {
            precondition(ok(ask(desk, offer(true))) && desk.choose(.rejected) != nil)
            precondition(ask(desk, ["kind": "sign", "round": round, "input": bad])["signature"] == nil)
            precondition(ask(desk, ["kind": "sign", "round": round, "input": input(watch, "REJECTED")])["signature"] == nil)
            precondition(ok(ask(desk, result("NOT_SENT"))) && desk.state == .notSent)
        }
        // "Approved" is never shown for a review that could not be approved here; an odd status is not known.
        precondition(ok(ask(desk, offer())) && desk.choose(.rejected) != nil && ok(ask(desk, result("APPROVED"))) && desk.state == .unknown)
        precondition(ok(ask(desk, offer(true))) && desk.choose(.approved) != nil && ok(ask(desk, result("APPROVED"))) && desk.state == .approved)

        // Decided elsewhere in the meantime: said as such, never as this Watch's own decision.
        precondition(ok(ask(desk, offer(true))) && desk.choose(.approved) != nil && ok(ask(desk, result("ALREADY"))) && desk.state == .already)

        // The iPhone let go of the review in the moment of the tap: nothing was sent.
        precondition(ok(ask(desk, offer())) && desk.choose(.rejected) != nil)
        precondition(ok(ask(desk, ["kind": "clear", "round": round])) && desk.state == .notSent)
        // A lost result does not hold the next review up, and what is late for the old one counts nowhere.
        precondition(ok(ask(desk, offer())) && desk.choose(.rejected) != nil)
        precondition(ask(desk, ["kind": "sign", "round": round, "input": input(watch, "REJECTED")])["signature"] != nil)
        let old = result("REJECTED"), oldClear: [String: Any] = ["kind": "clear", "round": round]
        round = 2
        precondition(ok(ask(desk, offer())) && desk.state == .offered)
        precondition(ok(ask(desk, oldClear)) && desk.state == .offered)
        precondition(desk.choose(.rejected) != nil && !ok(ask(desk, old)) && desk.state == .sending)
        precondition(ask(desk, ["kind": "sign", "round": 1, "input": input(watch, "REJECTED")])["signature"] == nil)
        precondition(ok(ask(desk, result("NOT_SENT"))) && desk.state == .notSent)

        // Time: an offer that is not repeated goes, a tap without an outcome is not known, an outcome is put away.
        let start = ContinuousClock.now
        precondition(ok(ask(desk, offer(), at: start)))
        desk.expire(now: start.advanced(by: .seconds(24)))
        precondition(desk.state == .offered)
        precondition(desk.choose(.rejected, now: start.advanced(by: .seconds(25))) == nil && desk.state == .idle)
        precondition(ok(ask(desk, offer(), at: start)) && desk.choose(.rejected, now: start) != nil)
        desk.expire(now: start.advanced(by: .seconds(150)))
        precondition(desk.state == .unknown)
        desk.expire(now: .now.advanced(by: .seconds(61)))
        precondition(desk.state == .idle)
        // Not taken by the iPhone, or the app left the front.
        precondition(ok(ask(desk, offer())) && desk.choose(.rejected) != nil)
        desk.notTaken()
        precondition(desk.state == .notSent)
        precondition(ok(ask(desk, offer())))
        desk.rest()
        precondition(desk.state == .idle && desk.offer == nil)

        // Two enrolments, and the passcode prompt of the older one is answered last: the newer key stays.
        var jobs: [() -> Void] = [], answers: [String: [String: Any]] = [:]
        let slow = WatchDesk(open: { tenant, user, device, key in
            let signing = P256.Signing.PrivateKey()
            return WatchDecisionKey(tenant: tenant, user: user, device: device, key: key, publicKey: signing.publicKey.x963Representation) {
                try signing.signature(for: $0).rawRepresentation
            }
        }, nowMs: { now }, work: { jobs.append($0) }, back: { $0() })
        func send(_ name: String, _ message: [String: Any]) {
            slow.receive(WatchDesk.head + (try! JSONSerialization.data(withJSONObject: message))) {
                precondition(answers[name] == nil)
                answers[name] = (try! JSONSerialization.jsonObject(with: $0) as! [String: Any])
            }
        }
        send("older", enroll)
        send("newer", enroll)
        precondition(jobs.count == 2 && answers.isEmpty)
        jobs[1]()
        jobs[0]()
        precondition(answers["newer"]!["signature"] != nil && !ok(answers["older"]!) && answers["older"]!["signature"] == nil)
        send("offer", offer())
        precondition(ok(answers["offer"]!) && slow.choose(.rejected) != nil)
        send("sign", ["kind": "sign", "round": round, "input": input(answers["newer"]!, "REJECTED")])
        jobs[2]()
        precondition(answers["sign"]!["signature"] != nil)

        // A refused passcode at the enrolment leaves no key behind.
        denied = true
        precondition(ask(desk, enroll)["signature"] == nil)
        denied = false
        precondition(!ok(ask(desk, offer())))
        print("check-watch-link: ok")
    }
}
