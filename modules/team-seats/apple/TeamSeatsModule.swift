import ExpoModulesCore
import UIKit

public final class TeamSeatsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TeamSeats")

    Constant("supported") { TeamSeatsStore.supported }

    AsyncFunction("offers") { (productIds: [String]) async throws -> [[String: Any]] in
      try await TeamSeatsStore.offers(productIds)
    }
    AsyncFunction("chains") { () async throws -> [[String: Any]] in
      try await TeamSeatsStore.chains()
    }
    AsyncFunction("purchase") { (productId: String, seats: Int) async throws -> [String: Any] in
      guard let scene = await Self.activeScene() else { return ["outcome": "refused"] }
      return try await TeamSeatsStore.purchase(productId, seats: seats, in: scene)
    }
    AsyncFunction("finish") { (transactionId: String) async in
      await TeamSeatsStore.finish(transactionId)
    }
  }

  @MainActor private static func activeScene() -> UIWindowScene? {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
  }
}
