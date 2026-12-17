import Foundation

enum SharePreview: Equatable {
    case idle, loading, invalid, ready(String), closed

    static func read(_ url: URL) -> Data? {
        guard url.isFileURL, let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
              values.isRegularFile == true, values.isSymbolicLink != true,
              let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        // One extra byte distinguishes an oversize item from a valid full preview.
        return try? handle.read(upToCount: 4097)
    }

    mutating func begin() -> Bool {
        guard self == .idle else { return false }
        self = .loading
        return true
    }

    mutating func receive(_ data: Data?) {
        guard self == .loading else { return }
        guard let data, data.count <= 4096, let text = String(data: data, encoding: .utf8),
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !text.contains("\0") else { self = .invalid; return }
        self = .ready(text)
    }

    mutating func close(done: Bool) -> Bool {
        guard self != .closed else { return false }
        if done { guard case .ready = self else { return false } }
        self = .closed
        return true
    }
}
