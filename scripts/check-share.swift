import Foundation

@main
struct CheckShare {
    static func main() {
        let sample = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: sample) }
        try! Data(repeating: 65, count: 65536).write(to: sample)
        precondition(SharePreview.read(sample)?.count == 4097)
        try! Data(repeating: 65, count: 4096).write(to: sample)
        precondition(SharePreview.read(sample)?.count == 4096)
        precondition(SharePreview.read(sample.deletingLastPathComponent()) == nil)
        var preview = SharePreview.idle
        let message = Data("hello".utf8)
        preview.receive(message)
        precondition(preview == .idle && !preview.close(done: true))
        precondition(preview.begin())
        precondition(!preview.begin())
        precondition(preview.close(done: false))
        preview.receive(message)
        precondition(preview == .closed)
        for data in [nil, Data([255]), Data([0]), Data("  ".utf8), Data(repeating: 65, count: 4097)] {
            preview = .loading
            preview.receive(data)
            precondition(preview == .invalid)
            precondition(!preview.close(done: true))
            precondition(preview.close(done: false))
        }
        for done in [true, false] {
            preview = .loading
            preview.receive(message)
            precondition(preview == .ready("hello"))
            precondition(preview.close(done: done))
            precondition(!preview.close(done: done))
            preview.receive(message)
            precondition(preview == .closed)
        }
        print("Share checks passed")
    }
}
