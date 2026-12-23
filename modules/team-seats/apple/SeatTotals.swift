import Foundation

/// The App Store sells a group of at most 100.
let maximumSeats = 100

/// Seats fill the first price step, then the next one. nil when the steps leave a seat without a price.
func seatTotals(_ tiers: [(from: Int, to: Int?, price: Decimal)]) -> [Decimal]? {
  var totals: [Decimal] = []
  var total = Decimal.zero
  for seat in 1...maximumSeats {
    let fitting = tiers.filter { $0.from <= seat && seat <= $0.to ?? Int.max }
    guard fitting.count == 1 else { return nil }
    total += fitting[0].price
    totals.append(total)
  }
  return totals
}
