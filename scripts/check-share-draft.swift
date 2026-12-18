import Foundation

@main
struct CheckDraft {
    static func main() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let text = "Only in the local draft"
        let box = DraftBox(dir: dir)
        let now = Date(timeIntervalSince1970: 1800000000)
        let a = try box.arm(now)
        precondition(DraftBox.offer(dir, now) == a)
        precondition(!DraftBox.put(text, a, dir, now.addingTimeInterval(120)))
        precondition(!DraftBox.put(String(repeating: "a", count: 4001), a, dir, now))
        precondition(DraftBox.put(text, a, dir, now))
        precondition(!DraftBox.put("duplicate", a, dir, now))
        for url in try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
            let bytes = try Data(contentsOf: url)
            precondition(bytes.range(of: Data(text.utf8)) == nil)
        }
        precondition(box.take(a.id, now) == text)
        precondition(box.take(a.id, now) == nil)
        let b = try box.arm(now)
        precondition(!DraftBox.put(text, a, dir, now))
        precondition(DraftBox.put(text, b, dir, now))
        box.cancel(b.id)
        precondition(box.take(b.id, now) == nil)
        let c = try box.arm(now)
        precondition(DraftBox.put(text, c, dir, now))
        precondition(box.take(c.id, now.addingTimeInterval(120)) == nil)
        let d = try box.arm(now)
        precondition(DraftBox.put(text, d, dir, now))
        let e = try box.arm(now)
        precondition(box.take(d.id, now) == nil)
        precondition(DraftBox.put(text, e, dir, now))
        precondition(box.take(e.id, now) == text)
        let f = try box.arm(now)
        precondition(DraftBox.put(text, f, dir, now))
        var packet = try Data(contentsOf: f.response(dir))
        packet[packet.count - 1] ^= 1
        try packet.write(to: f.response(dir))
        precondition(box.take(f.id, now) == nil)
        precondition(!FileManager.default.fileExists(atPath: f.response(dir).path))
        print("Share draft checks passed")
    }
}
