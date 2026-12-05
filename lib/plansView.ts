import type { IapStatus } from "./iap";

// Red-phase stub: mirrors the behavior before BRA-256 (same for every platform).
export function plansEmptyState(input: { platform: "ios" | "android"; status: IapStatus; packageCount: number }) {
  if (input.status === "INITIALIZING") return { kind: "loading" as const };
  if (input.status === "UNAVAILABLE") {
    return { kind: "load-failed" as const, titleKey: "plans.unavailableTitle", descKey: "plans.unavailableDesc", showStoreLink: true, showAutoRenewLegal: true };
  }
  if (input.packageCount === 0) {
    return { kind: "no-offerings" as const, titleKey: null, descKey: "plans.noOfferings", showStoreLink: false, showAutoRenewLegal: true };
  }
  return { kind: "offerings" as const };
}
