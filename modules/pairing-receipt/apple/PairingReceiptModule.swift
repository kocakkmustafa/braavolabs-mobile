import ExpoModulesCore
import ExpoNotifications
import UIKit

public final class PairingReceiptModule: Module, NotificationDelegate {
  public func definition() -> ModuleDefinition {
    Name("PairingReceipt")
    Events("challenge")
    OnStartObserving {
      NotificationCenterManager.shared.addDelegate(self)
    }
    OnStopObserving {
      NotificationCenterManager.shared.removeDelegate(self)
    }
    OnDestroy {
      NotificationCenterManager.shared.removeDelegate(self)
    }
  }

  // Only the app delegate remote fetch overload. Leave completion ownership
  // with Expo, including when another delegate handles the same push.
  public func didReceive(_ userInfo: [AnyHashable: Any],
                         completionHandler: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
    guard Thread.isMainThread else { return false }
    MainActor.assumeIsolated {
      if let body = pairingReceipt(userInfo, active: UIApplication.shared.applicationState == .active) {
        sendEvent("challenge", body)
      }
    }
    return false
  }
}
