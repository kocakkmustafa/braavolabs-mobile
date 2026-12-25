import Combine
import Foundation

// MOB-12 with EK4-05: what the Watch app does with the messages of an iPhone that shows a
// verified review. No WatchConnectivity here, so scripts/check-watch-link.swift can run it on a Mac.
//
// iPhone to Watch: enroll, offer (repeated while the review is open in front), clear, sign, result.
// Watch to iPhone: tap. The Watch signs only the grant of the approval that is on its own screen,
// with the choice that was just tapped here. OFF until the iPhone app has its switches on:
// without a message from it this file does nothing.
final class WatchDesk: ObservableObject {
    static let head = Data("decide-v1:".utf8)
    static let offerLife: Duration = .seconds(25)
    static let sendLife: Duration = .seconds(150)
    static let endLife: Duration = .seconds(60)
    static let enrollWindowMs: Int64 = 120_000

    // `round` names one showing of a review on the iPhone. What belongs to an older one counts nowhere.
    struct Offer: Equatable { let round: Int64; let id: String; let text: String; let whole: Bool; let canApprove: Bool }
    enum State: Equatable { case idle, offered, sending, approved, rejected, already, unknown, notSent }
    enum Choice: String { case approved = "APPROVED", rejected = "REJECTED" }

    private struct Message: Decodable {
        let kind: String
        var tenant, user, phoneDevice, phoneKey, approvalId, text, input, status: String?
        var expiresAtMs, round: Int64?
        var whole, canApprove: Bool?
    }
    typealias Open = (_ tenant: String, _ user: String, _ device: String, _ key: String) -> WatchDecisionKey?
    typealias Reply = (Data) -> Void

    @Published private(set) var state = State.idle
    @Published private(set) var offer: Offer?
    private var key: WatchDecisionKey?
    private var enrolment = 0
    private var choice: Choice?
    private var since = ContinuousClock.now
    private let open: Open
    private let nowMs: () -> Int64
    // A signature may ask for the passcode, so it never blocks the screen.
    private let work: (@escaping () -> Void) -> Void
    private let back: (@escaping () -> Void) -> Void

    init(open: @escaping Open = WatchDecisionKey.open,
         nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
         work: @escaping (@escaping () -> Void) -> Void = { job in DispatchQueue.global(qos: .userInitiated).async { job() } },
         back: @escaping (@escaping () -> Void) -> Void = { job in DispatchQueue.main.async { job() } }) {
        self.open = open
        self.nowMs = nowMs
        self.work = work
        self.back = back
    }

    static func owns(_ data: Data) -> Bool { data.starts(with: head) }

    private static func json(_ value: [String: Any]) -> Data {
        (try? JSONSerialization.data(withJSONObject: value, options: .sortedKeys)) ?? Data()
    }
    private static let yes = json(["ok": true]), no = json(["ok": false])

    // Called on the main thread. Every message is answered exactly once.
    func receive(_ data: Data, now: ContinuousClock.Instant = .now, reply: @escaping Reply) {
        guard Self.owns(data), data.count <= 32_768,
              let message = try? JSONDecoder().decode(Message.self, from: data.dropFirst(Self.head.count))
        else { reply(Self.no); return }
        switch message.kind {
        case "enroll": enroll(message, reply)
        case "offer": reply(show(message, now) ? Self.yes : Self.no)
        case "clear":
            if state == .offered, message.round == offer?.round { hide() }
            // The iPhone let go of this review before it used the tap: nothing was signed.
            if message.round == offer?.round { notTaken() }
            reply(Self.yes)
        case "sign": sign(message, reply)
        case "result": reply(settle(message) ? Self.yes : Self.no)
        default: reply(Self.no)
        }
    }

    // A new key for each enrolment. It counts only once the iPhone's key and the server agreed to it.
    private func enroll(_ m: Message, _ reply: @escaping Reply) {
        let id = { UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "") }
        let device = "watch:" + id(), keyId = "wkey:" + id(), now = nowMs()
        // The iPhone never enrols during a decision, so a tap that still waits here is an old one.
        guard let tenant = m.tenant, let user = m.user, let phoneDevice = m.phoneDevice, let phoneKey = m.phoneKey,
              let expiry = m.expiresAtMs, expiry > now, expiry <= now + Self.enrollWindowMs,
              let fresh = open(tenant, user, device, keyId)
        else { reply(Self.no); return }
        hide()
        key = nil
        enrolment += 1
        let mine = enrolment
        work {
            let signature = fresh.possession(phoneDevice: phoneDevice, phoneKey: phoneKey, expiresAtMs: expiry)
            self.back {
                // A prompt of an older question that is answered late does not replace a newer key.
                guard let signature, mine == self.enrolment else { reply(Self.no); return }
                self.key = fresh
                reply(Self.json(["device": device, "key": keyId, "signature": signature,
                                 "publicKey": fresh.publicKey.map { String(format: "%02x", $0) }.joined()]))
            }
        }
    }

    private func show(_ m: Message, _ now: ContinuousClock.Instant) -> Bool {
        guard key != nil, let round = m.round, let id = m.approvalId, let text = m.text, !text.isEmpty,
              let whole = m.whole, let canApprove = m.canApprove, whole || !canApprove else { return false }
        // A repeat that was on its way when the person tapped does not undo the tap. A new showing does:
        // the iPhone is past the old one, and shows its outcome itself.
        if state == .sending, round == offer?.round { return true }
        let next = Offer(round: round, id: id, text: text, whole: whole, canApprove: canApprove)
        if offer != next { offer = next }
        if state != .offered { state = .offered }
        choice = nil
        since = now
        return true
    }

    // The tap to send to the iPhone. Only what is on the screen can be chosen, and only once.
    func choose(_ picked: Choice, now: ContinuousClock.Instant = .now) -> Data? {
        expire(now: now)
        guard state == .offered, let offer, picked == .rejected || offer.canApprove else { return nil }
        choice = picked
        state = .sending
        since = now
        return Self.head + Self.json(["kind": "tap", "round": offer.round, "approvalId": offer.id, "decision": picked.rawValue])
    }

    // The iPhone did not take the tap: nothing was signed.
    func notTaken() {
        // A grant already asked for a signature, so the iPhone did take it: its result follows.
        guard state == .sending, choice != nil else { return }
        finish(.notSent)
    }

    private func sign(_ m: Message, _ reply: @escaping Reply) {
        // The tap is spent here: one tap makes at most one signature.
        guard state == .sending, let key, let offer, m.round == offer.round, let picked = choice, let input = m.input else { reply(Self.no); return }
        choice = nil
        let now = nowMs()
        work {
            let signature = key.sign(input, approval: offer.id, decision: picked.rawValue, nowMs: now)
            self.back { reply(signature.map { Self.json(["signature": $0]) } ?? Self.no) }
        }
    }

    // Only the iPhone knows the server's answer. Anything else it says is "not known".
    private func settle(_ m: Message) -> Bool {
        guard state == .sending, let offer, m.round == offer.round, m.approvalId == offer.id else { return false }
        switch m.status {
        case "APPROVED" where offer.canApprove: finish(.approved)
        case "REJECTED": finish(.rejected)
        case "ALREADY": finish(.already)
        case "NOT_SENT": finish(.notSent)
        default: finish(.unknown)
        }
        return true
    }

    private func finish(_ end: State) {
        since = .now
        choice = nil
        offer = nil
        state = end
    }

    func expire(now: ContinuousClock.Instant = .now) {
        let age = since.duration(to: now)
        switch state {
        case .idle: break
        case .offered: if age >= Self.offerLife || age < .zero { hide() }
        case .sending: if age >= Self.sendLife { finish(.unknown) }
        // The outcome stays long enough to be read, then it is put away.
        case .approved, .rejected, .already, .unknown, .notSent: if age >= Self.endLife { hide() }
        }
    }

    // The app left the front. A tap on its way keeps its place: its outcome must not be lost.
    func rest() { if state != .sending { hide() } }

    private func hide() {
        choice = nil
        offer = nil
        if state != .idle { state = .idle }
    }
}
