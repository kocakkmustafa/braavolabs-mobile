// Synthetic host test of the real WidgetBridge.swift: who may write the number, and when the system hears the end of a push.
// lib/homeWidgetBuild.test.ts builds it on a Mac with scripts/home-widget-host and a throw-away group.
import Foundation
import UIKit
import WidgetKit

@main
struct CheckHomeWidgetBridge {
    static let app = UIApplication.shared
    static let bridge = WidgetBridge()

    static func begin() -> String {
        var ticket = "none"
        bridge.beginV1 { ticket = $0[0] as! String }
        return ticket
    }
    static func publish(_ ticket: String, _ count: Double) -> Bool {
        var ok = false
        bridge.publishV1(ticket, pending: count) { ok = $0[0] as! Bool }
        return ok
    }
    static func turn(_ seconds: TimeInterval = 0.02) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
    static var shown: Int? { WidgetStore.load().count?.pending }

    static func main() {
        // A number needs the ticket of a reading that is still open.
        precondition(!publish("made up", 1) && shown == nil)
        let first = begin()
        for wrong in [-1, 1.5, .nan, .infinity] { precondition(!publish(first, wrong)) }
        precondition(publish(first, 4) && shown == 4 && WidgetCenter.shared.reloads == 1)
        bridge.endV1(first)
        precondition(app.open.isEmpty && !publish(first, 5) && shown == 4)

        // No connection: the number stays with its time and the widget is told.
        let lost = begin(), readAt = WidgetStore.load().count!.readAt
        bridge.offlineV1(lost)
        precondition(WidgetStore.load().shown(at: Date()) == WidgetNote(count: WidgetCount(pending: 4, readAt: readAt), why: .offline))
        precondition(publish(lost, 6) && WidgetStore.load().shown(at: Date()).why == nil)

        // A clear ends every reading: neither a number nor "no connection" comes after it.
        let late = begin()
        bridge.clearV1("signedOut")
        precondition(app.open.isEmpty && shown == nil && WidgetStore.load().why == .signedOut)
        precondition(!publish(late, 7) && !publish(lost, 7))
        bridge.offlineV1(late)
        precondition(shown == nil && WidgetStore.load().why == .signedOut)
        bridge.clearV1("a text of the server")
        precondition(WidgetStore.load().why == .never)

        // The system takes its time back: that reading is over.
        let expired = begin()
        app.open.values.forEach { $0() }
        precondition(app.open.isEmpty && !publish(expired, 8))
        app.givesTime = false
        precondition(begin() == "")
        app.givesTime = true

        // The language is kept beside the number, and a clear leaves it.
        bridge.languageV1("ar")
        let reloads = WidgetCenter.shared.reloads
        bridge.languageV1("ar")
        bridge.clearV1("off")
        precondition(WidgetStore.language == "ar" && WidgetCenter.shared.reloads == reloads + 1)

        // A push in front, or with nobody waiting, goes to the others untouched.
        var told = 0, woken = 0
        let done: (UIBackgroundFetchResult) -> Void = { _ in told += 1 }
        bridge.waitForWakeV1 { _ in woken += 1 }
        WidgetBridge.pushArrived(done)(.noData)
        precondition(told == 1 && woken == 0)
        app.applicationState = .background

        // The end is told once, after both the others and the reading.
        var others = WidgetBridge.pushArrived(done)
        precondition(woken == 1)
        let reading = begin()
        bridge.endV1(reading)
        turn()
        precondition(told == 1)
        others(.noData)
        turn()
        others(.noData)
        turn()
        precondition(told == 2)
        WidgetBridge.pushArrived(done)(.noData)
        precondition(told == 3 && woken == 1) // one wake for each waiting call

        // The other order, and a reading for which there is no time.
        bridge.waitForWakeV1 { _ in woken += 1 }
        others = WidgetBridge.pushArrived(done)
        others(.noData)
        turn()
        precondition(told == 3)
        app.givesTime = false
        precondition(begin() == "" && told == 4)
        app.givesTime = true

        // A clear or a reload of the JavaScript side does not leave the push open, and takes the waiting call.
        bridge.waitForWakeV1 { _ in woken += 1 }
        WidgetBridge.pushArrived(done)(.noData)
        _ = begin()
        bridge.waitForWakeV1 { _ in woken += 1 }
        bridge.invalidate()
        turn()
        precondition(told == 5 && app.open.isEmpty)
        let before = woken
        WidgetBridge.pushArrived(done)(.noData)
        precondition(told == 6 && woken == before)

        // Nobody answers: the system still hears the end, once.
        WidgetBridge.pushLimit = 0.05
        bridge.waitForWakeV1 { _ in }
        others = WidgetBridge.pushArrived(done)
        turn(0.2)
        precondition(told == 7)
        others(.noData)
        _ = begin()
        bridge.clearV1("off")
        turn()
        precondition(told == 7)
        print("home widget bridge: ok")
    }
}
