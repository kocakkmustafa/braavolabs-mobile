import type { IapStatus } from "./iap";

/**
 * Which block the Plans screen shows, as a pure function of the platform, the
 * in-app-purchase status and the number of store offerings that were loaded.
 *
 * BRA-256: subscriptions are sold only through the iOS app (App Store); the web
 * pricing page tells people to subscribe there. So when in-app purchase is not
 * available the screen says so plainly. It never sends the user back to the web
 * (that made a loop with the pricing page) and never talks about store
 * consoles or simulators, which are developer wording.
 *
 * `offerings` / `loading` keep the existing purchase screen untouched.
 */
type EmptyStateCopy = {
  descKey: string;
  /** Native store "manage subscriptions" button (not a web page). */
  showStoreLink: boolean;
  /** Auto-renew disclaimer and the manage-subscription link (iOS store terms). */
  showAutoRenewLegal: boolean;
};

export type PlansEmptyState =
  | { kind: "loading" }
  | { kind: "offerings" }
  | ({ kind: "load-failed" | "ios-only"; titleKey: string } & EmptyStateCopy)
  | ({ kind: "no-offerings"; titleKey: null } & EmptyStateCopy);

export function plansEmptyState(input: {
  platform: "ios" | "android";
  status: IapStatus;
  packageCount: number;
  /** True once the product list request has finished (with or without products). */
  offeringsLoaded: boolean;
}): PlansEmptyState {
  const { platform, status, packageCount, offeringsLoaded } = input;
  if (status === "INITIALIZING") return { kind: "loading" };
  // Connection ready but product list still in flight: keep the skeleton (no
  // false empty-state flash). An UNAVAILABLE connection is final, never waits.
  if (status === "READY" && !offeringsLoaded) return { kind: "loading" };
  if (status === "READY" && packageCount > 0) return { kind: "offerings" };

  // No offerings to sell. Only the iOS app sells subscriptions today.
  if (platform === "android") {
    return {
      kind: "ios-only",
      titleKey: "plans.iosOnlyTitle",
      descKey: "plans.iosOnlyDesc",
      showStoreLink: false,
      showAutoRenewLegal: false,
    };
  }
  if (status === "UNAVAILABLE") {
    return {
      kind: "load-failed",
      titleKey: "plans.unavailableTitle",
      descKey: "plans.unavailableDesc",
      showStoreLink: true,
      showAutoRenewLegal: true,
    };
  }
  return {
    kind: "no-offerings",
    titleKey: null,
    descKey: "plans.noOfferings",
    showStoreLink: false,
    showAutoRenewLegal: true,
  };
}
