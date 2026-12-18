import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    private var state = SharePreview.idle
    private var progress: Progress?
    private let content = UITextView()
    private let transfer = UIButton(type: .system)
    private var invite: DraftBox.Offer?
    private let action = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        // Bind before the preview is shown. Never adopt a later account's offer.
        invite = DraftBox.directory().flatMap { DraftBox.offer($0, Date()) }
        view.backgroundColor = .systemBackground
        let cancel = UIButton(type: .system)
        cancel.setTitle(String(localized: "Cancel"), for: .normal)
        cancel.addAction(UIAction { [weak self] _ in self?.finish(false) }, for: .touchUpInside)
        action.setTitle(String(localized: "Preview"), for: .normal)
        action.addAction(UIAction { [weak self] _ in self?.review() }, for: .touchUpInside)
        content.isEditable = false
        content.isSelectable = false
        content.font = .preferredFont(forTextStyle: .body)
        content.adjustsFontForContentSizeCategory = true
        content.text = String(localized: "Notice")
        transfer.isHidden = true
        transfer.setTitle(String(localized: "Transfer"), for: .normal)
        transfer.addAction(UIAction { [weak self] _ in self?.moveToDraft() }, for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [cancel, content, transfer, action])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let guide = view.safeAreaLayoutGuide
        let transferHeight = transfer.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        transferHeight.priority = UILayoutPriority(999) // A hidden arranged view collapses to zero.
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: guide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -16),
            cancel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            transferHeight,
            action.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(cancelPreview),
            name: .NSExtensionHostWillResignActive, object: nil)
    }

    private func review() {
        if case .ready = state { finish(true); return }
        guard state.begin() else { return }
        action.isEnabled = false
        guard let items = extensionContext?.inputItems, items.count == 1,
              let item = items.first as? NSExtensionItem,
              let attachments = item.attachments, attachments.count == 1,
              let provider = attachments.first,
              !provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
              let type = provider.registeredTypeIdentifiers.first(where: {
                  $0 == UTType.utf8PlainText.identifier || $0 == UTType.plainText.identifier
              }) else { receive(nil); return }
        // Read inside the provider callback while the temporary representation is valid.
        progress = provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, error in
            let data = error == nil ? url.flatMap(SharePreview.read) : nil
            DispatchQueue.main.async { self?.receive(data) }
        }
    }

    private func receive(_ data: Data?) {
        guard state == .loading else { return }
        progress = nil
        state.receive(data)
        if case .ready(let text) = state {
            content.text = text
            transfer.isHidden = invite == nil || text.utf16.count > 4000
            action.setTitle(String(localized: "Done"), for: .normal)
            action.isEnabled = true
        } else {
            content.text = String(localized: "Invalid")
            action.isHidden = true
        }
        UIAccessibility.post(notification: .layoutChanged, argument: content)
    }

    private func moveToDraft() {
        guard let invite, case .ready(let text) = state else { return }
        self.invite = nil
        transfer.isHidden = true
        guard let dir = DraftBox.directory(), DraftBox.put(text, invite, dir, Date()) else {
            content.text = String(localized: "Unavailable")
            return
        }
        finish(true)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        cancelPreview()
    }

    @objc private func cancelPreview() { finish(false) }

    private func finish(_ done: Bool) {
        guard state.close(done: done) else { return }
        invite = nil
        content.text = nil
        progress?.cancel()
        progress = nil
        if done { extensionContext?.completeRequest(returningItems: []) }
        else { extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) }
    }
}
