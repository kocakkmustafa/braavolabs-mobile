import UIKit

@objc(BraavoShareDraft)
final class ShareBridge: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }
    @objc var methodQueue: DispatchQueue { .main }
    private let box = DraftBox.directory().map(DraftBox.init)

    @objc func arm(_ reply: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active,
              let offer = try? box?.arm(Date()) else { reply([""]); return }
        let id = offer.id
        DispatchQueue.main.asyncAfter(deadline: .now() + 120) { [weak self] in self?.box?.cancel(id) }
        reply([id.uuidString])
    }

    @objc func cancel(_ token: String) {
        if let id = UUID(uuidString: token) { box?.cancel(id) }
    }

    @objc func take(_ token: String, reply: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active,
              let id = UUID(uuidString: token) else { cancel(token); reply([""]); return }
        reply([box?.take(id, Date()) ?? ""])
    }
}
