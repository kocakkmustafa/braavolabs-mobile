import AppIntents
import UIKit

@MainActor
@objc(BraavoShortcutStatus)
final class ShortcutBridge: NSObject {
    private static var cache = PendingCount()
    @objc nonisolated static func requiresMainQueueSetup() -> Bool { false }
    @objc nonisolated var methodQueue: DispatchQueue { .main }

    @objc func clear() { Self.cache.clear() }

    @objc func publishChecked(_ active: Double, pending: Double, activeLabel: String, pendingLabel: String,
                              start: Bool, result: @escaping ([Any]) -> Void) {
        guard UIApplication.shared.applicationState == .active,
              UIApplication.shared.isProtectedDataAvailable,
              Self.cache.publish(pending, start: start, now: .now)
        else { clear(); result([false]); return }
        result([true])
    }

    static var current: PendingCount.Grant? {
        // Siri can cover the dashboard while asking for confirmation.
        guard UIApplication.shared.applicationState != .background,
              UIApplication.shared.isProtectedDataAvailable else { return nil }
        return cache.current(now: .now)
    }
}

struct PendingApprovalIntent: AppIntent {
    static let title = LocalizedStringResource("Pending approvals", table: "BraavoShortcuts")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let unavailable = IntentDialog(LocalizedStringResource("Shortcuts unavailable", table: "BraavoShortcuts"))
        try Task.checkCancellation()
        guard let grant = ShortcutBridge.current else { return .result(dialog: unavailable) }
        let prompt = IntentDialog(LocalizedStringResource("Read the pending approval count aloud?", table: "BraavoShortcuts"))
        if #available(iOS 18, *) {
            try await requestConfirmation(dialog: prompt)
        } else {
            try await requestConfirmation(result: .result(dialog: prompt))
        }
        try Task.checkCancellation()
        guard grant == ShortcutBridge.current else { return .result(dialog: unavailable) }
        return .result(dialog: "\(grant.count)")
    }
}

struct ApprovalShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: PendingApprovalIntent(), phrases: ["Pending approvals in \(.applicationName)"],
                    shortTitle: LocalizedStringResource("Pending approvals", table: "BraavoShortcuts"), systemImageName: "checkmark.shield")
    }
    static var shortcutTileColor: ShortcutTileColor { .navy }
}
