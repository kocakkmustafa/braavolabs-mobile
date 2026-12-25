import SwiftUI
import WidgetKit

struct WaitingEntry: TimelineEntry {
    let date: Date
    /// nil: nothing that may be shown (switched off, signed out, or read too long ago).
    let count: WidgetCount?
}

struct WaitingProvider: TimelineProvider {
    func placeholder(in context: Context) -> WaitingEntry { WaitingEntry(date: .now, count: nil) }

    func getSnapshot(in context: Context, completion: @escaping (WaitingEntry) -> Void) {
        // The gallery shows how it looks, not the person's own number.
        completion(context.isPreview ? WaitingEntry(date: .now, count: WidgetCount(pending: 2, readAt: .now)) : now())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WaitingEntry>) -> Void) {
        let first = now()
        var entries = [first]
        if let count = first.count {
            // The number goes away by itself, also when the app is not opened again.
            entries.append(WaitingEntry(date: count.readAt.addingTimeInterval(WidgetCount.shownFor), count: nil))
        }
        completion(Timeline(entries: entries, policy: .never))
    }

    private func now() -> WaitingEntry {
        let date = Date.now
        let count = WidgetStore.load()
        return WaitingEntry(date: date, count: count?.isShown(at: date) == true ? count : nil)
    }
}

struct WaitingView: View {
    let entry: WaitingEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: "checkmark.shield").foregroundStyle(.orange)
                Text(verbatim: "Braavolabs").font(.caption).lineLimit(1).minimumScaleFactor(0.7)
            }
            .accessibilityHidden(true)
            Spacer(minLength: 0)
            Text(verbatim: entry.count.map { $0.pending.formatted() } ?? "—")
                .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
                .privacySensitive()
            Text("Waiting").font(.footnote).lineLimit(2).minimumScaleFactor(0.7)
            if let count = entry.count {
                Text(count.readAt, style: .time).font(.caption2).foregroundStyle(.secondary)
            } else {
                Text("Open").font(.caption2).foregroundStyle(.secondary).lineLimit(2).minimumScaleFactor(0.7)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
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
            .supportedFamilies([.systemSmall])
    }
}
