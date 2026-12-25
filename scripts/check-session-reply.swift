// Host test of modules/session-reply/apple/ReplyDesk.swift.
// swiftc -parse-as-library modules/session-reply/apple/ReplyDesk.swift scripts/check-session-reply.swift -o /tmp/x && /tmp/x
@main
struct CheckSessionReply {
    static func main() {
        var desk = ReplyDesk()
        // Nothing is taken that did not arrive, and one answer is taken once.
        precondition(!desk.take("a", at: 0) && !desk.end("a"))
        precondition(desk.arrive("a", at: 0) && !desk.arrive("a", at: 0))
        precondition(desk.take("a", at: 0) && !desk.take("a", at: 0) && !desk.arrive("a", at: 0))
        // Taken and done: the app tells the outcome itself.
        precondition(!desk.end("a") && !desk.take("a", at: 0))
        // Not taken in time: the person is told once, and it is never sent later.
        precondition(desk.arrive("b", at: 0) && desk.arrive("c", at: 0))
        precondition(desk.end("b") && !desk.end("b") && !desk.take("b", at: 0))
        precondition(desk.take("c", at: 0))
        // Too late to show the outcome: not started, and the end says that nothing was sent.
        precondition(desk.arrive("d", at: 5) && !desk.take("d", at: 13.1) && desk.end("d"))
        precondition(desk.arrive("e", at: 5) && desk.take("e", at: 13))
        print("check-session-reply: ok")
    }
}
