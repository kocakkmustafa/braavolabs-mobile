// Host test of modules/session-reply/apple/ReplyDesk.swift.
// swiftc -parse-as-library modules/session-reply/apple/ReplyDesk.swift scripts/check-session-reply.swift -o /tmp/x && /tmp/x
@main
struct CheckSessionReply {
    static func main() {
        var desk = ReplyDesk()
        // Nothing is taken that did not arrive, and one answer is taken once.
        precondition(!desk.take("a") && !desk.end("a"))
        precondition(desk.arrive("a") && !desk.arrive("a"))
        precondition(desk.take("a") && !desk.take("a") && !desk.arrive("a"))
        // Taken and done: the app tells the outcome itself.
        precondition(!desk.end("a") && !desk.take("a"))
        // Not taken in time: the person is told once, and it is never sent later.
        precondition(desk.arrive("b") && desk.arrive("c"))
        precondition(desk.end("b") && !desk.end("b") && !desk.take("b"))
        precondition(desk.take("c"))
        print("check-session-reply: ok")
    }
}
