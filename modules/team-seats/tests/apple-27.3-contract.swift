// Stand-in for the StoreKit declarations of Xcode 27.3 used by TeamSeatsStore.swift, copied from Apple's documentation
// (2026-12-23), so that this code can be type checked with an older SDK. Never part of an app. With Xcode 27.3 leave
// this file out of the command in docs/team-seats.md: the real declarations are there.
import Foundation
import StoreKit

@available(iOS 27.3, *)
extension Product {
  var supportsMultiSeatPurchase: Bool { fatalError() }
}
extension Product.PurchaseOption {
  static func seats(_ targetSeatQuantity: Int) -> Product.PurchaseOption { fatalError() }
}
@available(iOS 27.3, *)
extension Product.SubscriptionInfo {
  struct BillingInfo { let price: Decimal; let displayPrice: String }
}
@available(iOS 27.3, *)
extension Product.SubscriptionInfo.PricingTerms {
  struct SeatBasedPricing {
    struct PriceTier { let minimumSeats: Int; let maximumSeats: Int?; let billingInfo: Product.SubscriptionInfo.BillingInfo }
    let priceTiers: [PriceTier]
  }
  struct SinglePrice { let billingInfo: Product.SubscriptionInfo.BillingInfo }
  enum PricingModel { case singlePrice(SinglePrice), seatBased(SeatBasedPricing) }
  var pricingModel: PricingModel { fatalError() }
}
