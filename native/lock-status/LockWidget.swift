import ActivityKit
import SwiftUI
import WidgetKit

private typealias Context = ActivityViewContext<LockStatus>

private struct Count: View {
    let context: Context
    let approvals: Bool
    var compact = false

    var body: some View {
        let state = context.state
        let label = approvals ? state.pendingLabel : state.activeLabel
        let number = approvals ? state.pending : state.active
        let value = context.isStale ? "—" : String(number)
        HStack(spacing: 5) {
            Image(systemName: approvals ? "checkmark.shield" : "waveform")
                .foregroundStyle(approvals ? Color.orange : Color.mint)
            if !compact {
                Text(verbatim: label).font(.caption).lineLimit(2).minimumScaleFactor(0.8)
            }
            Text(verbatim: value).monospacedDigit().bold().privacySensitive()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: value))
        .privacySensitive()
    }
}

@main
struct LockWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LockStatus.self) { context in
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: "Braavolabs").font(.headline)
                HStack {
                    Count(context: context, approvals: false)
                    Spacer()
                    Count(context: context, approvals: true)
                }
            }
            .padding()
            .foregroundStyle(.white)
            .activityBackgroundTint(Color(white: 0.1))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) { Text(verbatim: "Braavolabs") }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        Count(context: context, approvals: false)
                        Spacer()
                        Count(context: context, approvals: true)
                    }
                }
            } compactLeading: {
                Count(context: context, approvals: false, compact: true)
            } compactTrailing: {
                Count(context: context, approvals: true, compact: true)
            } minimal: {
                Image(systemName: "waveform")
            }
        }
    }
}
