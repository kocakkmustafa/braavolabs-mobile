// Synthetic host test of the note shared by the app and the home screen widget.
// swiftc -parse-as-library native/home-widget/WidgetStore.swift scripts/check-home-widget.swift -o /tmp/x && /tmp/x
import Foundation

@main
struct CheckHomeWidget {
    static func main() {
        let read = Date(timeIntervalSince1970: 1_800_000_000)
        let fresh = WidgetNote(count: WidgetCount(pending: 4, readAt: read), why: nil)
        let late = read.addingTimeInterval(WidgetNote.shownFor)

        // A number is shown for 30 minutes and never a second longer.
        precondition(fresh.shown(at: read).count?.pending == 4)
        precondition(fresh.shown(at: late.addingTimeInterval(-1)).count?.pending == 4)
        precondition(fresh.shown(at: late) == WidgetNote(count: nil, why: .old))
        // The clock was set back.
        precondition(fresh.shown(at: read.addingTimeInterval(-61)) == WidgetNote(count: nil, why: .old))

        // No connection: said beside the number, and instead of it when it is too old.
        // It is news for 30 minutes too: nobody knows whether the phone is still without one.
        let lost = read.addingTimeInterval(600), later = late.addingTimeInterval(600)
        let offline = WidgetNote(count: fresh.count, why: .offline, offlineAt: lost)
        precondition(offline.shown(at: lost) == WidgetNote(count: fresh.count, why: .offline))
        precondition(offline.shown(at: late) == WidgetNote(count: nil, why: .offline))
        precondition(offline.shown(at: later) == WidgetNote(count: nil, why: .old))
        precondition(WidgetNote(count: nil, why: .offline, offlineAt: lost).shown(at: later).why == .old)
        precondition(WidgetNote(count: nil, why: .offline).shown(at: read).why == .old)

        // The widget draws itself again at exactly these moments.
        precondition(offline.changes(after: lost) == [late, later] && offline.changes(after: late) == [later])
        precondition(offline.changes(after: later).isEmpty && fresh.changes(after: read) == [late])

        // Without a number every reason keeps its own words; nothing stored is "never".
        precondition(WidgetNote().shown(at: read).why == .never)
        for why in WidgetWhy.allCases {
            if why != .offline { precondition(WidgetNote(count: nil, why: why).shown(at: read) == WidgetNote(count: nil, why: why)) }
            precondition(WidgetStore.read(["why": why.rawValue]).why == why)
        }

        // What is stored: a count, a time, one known word. Nothing else is read back.
        precondition(WidgetStore.read(WidgetStore.raw(offline)) == offline)
        precondition(Set(WidgetStore.raw(offline).keys) == ["pending", "readAt", "why", "offlineAt"])
        precondition(WidgetStore.read(nil) == WidgetNote())
        precondition(WidgetStore.read(["why": "Pay the invoice of Ada"]) == WidgetNote())
        precondition(WidgetStore.read(["pending": -1, "readAt": read]).count == nil)
        precondition(WidgetStore.read(["pending": 3]).count == nil)
        // The app's language with the phone's region and clock.
        var german = Locale.Components(identifier: "de_DE")
        german.hourCycle = .zeroToTwentyThree
        for tag in ["en", "ar", "pt-BR", "zh-Hans"] {
            let locale = WidgetStore.locale(tag, on: Locale(components: german))
            precondition(locale.language.languageCode == Locale(identifier: tag).language.languageCode)
            precondition(locale.region == "DE" && locale.hourCycle == .zeroToTwentyThree)
        }
        precondition(WidgetStore.locale("zh-Hans", on: Locale(identifier: "en_US")).language.script == "Hans")
        precondition(WidgetStore.locale("ar", on: Locale(identifier: "en_US")).language.characterDirection == .rightToLeft)
        print("home widget: ok")
    }
}
