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
        // The number goes away by itself, also when the app is not opened again.
        let moments = [date] + stored.changes(after: date)
        completion(Timeline(entries: moments.map { WaitingEntry(date: $0, note: stored.shown(at: $0)) }, policy: .never))
    }
}

struct WaitingView: View {
    let entry: WaitingEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.redactionReasons) private var redacted
    @Environment(\.locale) private var locale

    private var number: String? { entry.note.count.map { $0.pending.formatted(.number.locale(locale)) } }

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

    // Without a number its room belongs to the words that say why.
    @ViewBuilder private var figure: some View {
        if let number {
            Text(verbatim: number)
                .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
                .privacySensitive()
                .widgetAccentable()
        }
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
            if number != nil || !size.isAccessibilitySize { Text("Waiting").font(.footnote.weight(.medium)).lineLimit(2) }
            words.font(.caption).foregroundStyle(.secondary).lineLimit(number == nil ? nil : family == .systemMedium ? 4 : 3)
        }
        .minimumScaleFactor(size.isAccessibilitySize ? 0.5 : 0.6)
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
        // A widget cannot grow or scroll: beyond this size the words would be cut off.
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .containerBackground(.background, for: .widget)
        .widgetURL(URL(string: "braavolabs://approvals"))
    }
}

/// The widget speaks the language chosen in the app. Its name in the gallery follows the phone.
struct SpokenWaitingView: View {
    let entry: WaitingEntry
    @Environment(\.locale) private var phone
    @Environment(\.layoutDirection) private var direction

    var body: some View {
        let locale = WidgetStore.language.map { WidgetStore.locale($0, on: phone) }
        WaitingView(entry: entry)
            .environment(\.locale, locale ?? phone)
            .environment(\.layoutDirection, locale.map { $0.language.characterDirection == .rightToLeft ? .rightToLeft : .leftToRight } ?? direction)
    }
}

@main
struct HomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.kind, provider: WaitingProvider()) { SpokenWaitingView(entry: $0) }
            .configurationDisplayName("Waiting")
            .description("About")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}
