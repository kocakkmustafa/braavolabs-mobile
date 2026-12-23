import Foundation

// swiftc modules/team-seats/apple/SeatTotals.swift modules/team-seats/tests/main.swift -o /tmp/seat-totals && /tmp/seat-totals
func check(_ ok: Bool, _ what: String) {
  guard ok else { print("FAILED: \(what)"); exit(1) }
}

let flat = seatTotals([(1, nil, 7)])!
check(flat.count == 100 && flat[0] == 7 && flat[99] == 700, "one price")

let steps = seatTotals([(1, 10, Decimal(string: "9.99")!), (11, nil, 5)])!
check(steps[9] == Decimal(string: "99.90")! && steps[10] == Decimal(string: "104.90")!, "steps, exact")

check(seatTotals([]) == nil, "no price")
check(seatTotals([(2, nil, 7)]) == nil, "first seat without a price")
check(seatTotals([(1, 10, 7), (12, nil, 5)]) == nil, "gap")
check(seatTotals([(1, 10, 7), (10, nil, 5)]) == nil, "overlap")
check(seatTotals([(1, 50, 7)]) == nil, "ends before 100")
print("seat totals: ok")
