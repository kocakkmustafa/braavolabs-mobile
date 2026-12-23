import Foundation
import StoreKit
import UIKit

/// App Store subscriptions with a number of seats (EK4-04). Prices and totals come from the store and are formatted
/// here; how many seats count is decided by our server, never by this file.
/// developer.apple.com/documentation/storekit/supporting-multiseat-purchases-in-your-app
enum TeamSeatsStore {
  enum Failure: Error { case unverifiedTransaction }

  /// The store tells the price of a seat only from iOS 27.3 on; without a price nothing is offered.
  static var supported: Bool {
    #if BRAAVO_MULTISEAT
    if #available(iOS 27.3, *) { return AppStore.canMakePayments }
    #endif
    return false
  }

  /// Every product that can be bought by the seat now, with the total for 1, 2, ... 100 seats.
  static func offers(_ productIds: [String]) async throws -> [[String: Any]] {
    #if BRAAVO_MULTISEAT
    guard #available(iOS 27.3, *) else { return [] }
    return try await Product.products(for: productIds).compactMap { product -> [String: Any]? in
      guard product.supportsMultiSeatPurchase, let subscription = product.subscription,
            subscription.subscriptionPeriod.value == 1 else { return nil }
      let period: String
      switch subscription.subscriptionPeriod.unit {
      case .month: period = "monthly"
      case .year: period = "yearly"
      default: return nil
      }
      for terms in subscription.pricingTerms {
        guard case .seatBased(let pricing) = terms.pricingModel else { continue }
        let tiers = pricing.priceTiers.sorted { $0.minimumSeats < $1.minimumSeats }
        guard let totals = seatTotals(tiers.map { ($0.minimumSeats, $0.maximumSeats, $0.billingInfo.price) }) else { return nil }
        return [
          "productId": product.id,
          "period": period,
          "tiers": tiers.map { ["from": $0.minimumSeats, "price": $0.billingInfo.displayPrice] as [String: Any] },
          "totals": totals.map { $0.formatted(product.priceFormatStyle) },
        ]
      }
      return nil
    }
    #else
    return []
    #endif
  }

  /// All subscriptions this Apple account ever bought in this app, one row per chain with its newest purchase. Ended
  /// ones count: a new purchase continues the same chain, and that chain may belong to another account of ours.
  static func chains() async throws -> [[String: Any]] {
    var active = Set<UInt64>()
    for await result in Transaction.currentEntitlements {
      guard case .verified(let transaction) = result else { throw Failure.unverifiedTransaction }
      active.insert(transaction.originalID)
    }
    var newest: [UInt64: Transaction] = [:]
    for await result in Transaction.all {
      guard case .verified(let transaction) = result else { throw Failure.unverifiedTransaction }
      guard transaction.productType == .autoRenewable, transaction.ownershipType == .purchased else { continue }
      if let known = newest[transaction.originalID], known.purchaseDate >= transaction.purchaseDate { continue }
      newest[transaction.originalID] = transaction
    }
    return newest.values.map {
      ["transactionId": String($0.id), "productId": $0.productID, "active": active.contains($0.originalID)]
    }
  }

  /// `seats` is the total after the purchase. "refused": the store took nothing. "unknown": nobody can say.
  /// A bought transaction stays unfinished until our server has confirmed it.
  @MainActor
  static func purchase(_ productId: String, seats: Int, in scene: UIWindowScene) async throws -> [String: Any] {
    #if BRAAVO_MULTISEAT
    guard #available(iOS 27.3, *), (2...maximumSeats).contains(seats),
          let product = try? await Product.products(for: [productId]).first, product.supportsMultiSeatPurchase
    else { return ["outcome": "refused"] }
    do {
      switch try await product.purchase(confirmIn: scene, options: [.seats(seats)]) {
      case .success(.verified(let transaction)):
        return ["outcome": "purchased", "transactionId": String(transaction.id), "productId": transaction.productID]
      case .pending: return ["outcome": "pending"]
      case .userCancelled: return ["outcome": "cancelled"]
      default: return ["outcome": "unknown"]
      }
    } catch StoreKitError.userCancelled {
      return ["outcome": "cancelled"]
    } catch is Product.PurchaseError {
      return ["outcome": "refused"]
    } catch {
      return ["outcome": "unknown"]
    }
    #else
    return ["outcome": "refused"]
    #endif
  }

  static func finish(_ transactionId: String) async {
    for await result in Transaction.unfinished {
      if case .verified(let transaction) = result, String(transaction.id) == transactionId {
        await transaction.finish()
        return
      }
    }
  }
}
