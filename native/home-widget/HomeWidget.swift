import SwiftUI
import WidgetKit

struct WaitingEntry: TimelineEntry {
    let date: Date
    /// Already the note for this moment (`WidgetNote.shown`).
    let note: WidgetNote
}

struct WaitingProvider: TimelineProvider {
    func placeholder(in context: Context) -> WaitingEntry { WaitingEntry(date: .now, note: WidgetNote().shown(at: .now)) }

    func getSnapshot(in context: Context, completion: @escaping (WaitingEntry) -> Void) {
        // The gallery shows how it looks, not the person's own number.
        let sample = WidgetNote(count: WidgetCount(pending: 2, readAt: .now), why: nil)
        completion(WaitingEntry(date: .now, note: context.isPreview ? sample : WidgetStore.load().shown(at: .now)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WaitingEntry>) -> Void) {
        let stored = WidgetStore.load()
        let date = Date.now
        var entries = [WaitingEntry(date: date, note: stored.shown(at: date))]
        if let count = entries[0].note.count {
            // The number goes away by itself, also when the app is not opened again.
            let end = count.readAt.addingTimeInterval(WidgetCount.shownFor)
            entries.append(WaitingEntry(date: end, note: stored.shown(at: end)))
        }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct WaitingView: View {
    let entry: WaitingEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.redactionReasons) private var redacted

    private var number: String? { entry.note.count.map { $0.pending.formatted() } }

    /// The plain words under the number, or instead of it.
    private var words: Text {
        if let count = entry.note.count {
            let time = Text("AsOf \(Text(count.readAt, style: .time))")
            return entry.note.why == .offline ? Text(verbatim: "\u{2068}") + time + Text(verbatim: "\u{2069} · ") + Text("NoConnection") : time
        }
        switch entry.note.why ?? .never {
        case .never: return Text("Never")
        case .off: return Text("Off")
        case .signedOut: return Text("SignedOut")
        case .noCompany: return Text("NoCompany")
        case .refused: return Text("Refused")
        case .old: return Text("Old")
        case .offline: return Text("Offline")
        }
    }

    // Read aloud only what may be seen: on a locked phone the number is covered.
    private var spoken: Text {
        guard let number, !redacted.contains(.privacy) else { return words }
        return Text(verbatim: number + ", ") + words
    }

    private var figure: some View {
        Text(verbatim: number ?? "—")
            .font(.system(.largeTitle, design: .rounded).weight(.semibold))
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
            .privacySensitive()
            .widgetAccentable()
    }
    private var title: some View {
        HStack(spacing: 6) {
            Image(systemName: "checkmark.shield").foregroundStyle(.orange).widgetAccentable()
            // With very large text the room belongs to the number and its words.
            if !size.isAccessibilitySize { Text(verbatim: "Braavolabs").font(.caption).lineLimit(1).minimumScaleFactor(0.7) }
        }
    }
    private var explanation: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Waiting").font(.footnote.weight(.medium)).lineLimit(2)
            words.font(.caption).foregroundStyle(.secondary).lineLimit(family == .systemMedium ? 4 : 3)
        }
        .minimumScaleFactor(0.6)
    }

    var body: some View {
        Group {
            if family == .systemMedium {
                HStack(alignment: .center, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) { title; Spacer(minLength: 0); figure }
                    explanation.frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                VStack(alignment: .leading, spacing: 4) { title; Spacer(minLength: 0); figure; explanation }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("Waiting"))
        .accessibilityValue(spoken)
        .containerBackground(.background, for: .widget)
        .widgetURL(URL(string: "braavolabs://approvals"))
    }
}

@main
struct HomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.kind, provider: WaitingProvider()) { WaitingView(entry: $0) }
            .configurationDisplayName("Waiting")
            .description("About")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}
