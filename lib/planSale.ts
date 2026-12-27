/**
 * Whether the plan may be sold to this workspace now. Asked when the Plans screen opens and again right before the
 * store sheet: a workspace that already pays, here, on the web or in another store, is never sold a second plan.
 * No answer is no permission. Old servers do not send every field; a missing one never reads as "free to sell" alone.
 */
import { api, type CanonicalPaidPlan } from "./api";

export type PlanSale =
  | { kind: "open" }
  /** Pays already. `endsAt` only for a plan that was cancelled and still runs; `grace`: the last payment failed. */
  | { kind: "paid"; tier: CanonicalPaidPlan | null; place: "store" | "web" | "other-store" | "unknown"; grace: boolean; endsAt: string | null;
      /** The store may still collect a payment. Whatever became of it, a plan can be sold again from this day. */
      freeFrom?: string }
  /** Pays for a plan only our support can place. */
  | { kind: "support" }
  /** The subscription of this store account belongs to another workspace; the store would continue it there. */
  | { kind: "other-account" }
  /** Begun on this phone by another person or in another workspace, and it never reached them. Nobody else gets it.
   *  `waiting`: it still has to be allowed or paid, so there is no plan yet. */
  | { kind: "other-owner"; waiting?: true }
  /** This store account has a seat in the plan of another team: that is no purchase of its own. */
  | { kind: "given-seat" }
  /** The store put a newer purchase in the place of this one. */
  | { kind: "replaced" }
  /** The store waits for a payment that was begun: no plan yet, and no second sale. `asked`: somebody has to allow it. */
  | { kind: "pending"; asked?: true }
  | { kind: "unread" };

export class PlanNotForSaleError extends Error {
  readonly sale: PlanSale;
  constructor(sale: PlanSale) {
    super("The plan is not for sale to this workspace");
    this.name = "PlanNotForSaleError";
    this.sale = sale;
  }
}

const OWN_STORE = { ios: "apple", android: "google" } as const;
/** Web subscriptions that take money now or still can: an unpaid or paused one goes on once it is paid or resumed. */
const WEB_RUNNING = ["active", "trialing", "past_due", "incomplete", "unpaid", "paused"];
const paidTier = (value: unknown): CanonicalPaidPlan | null => value === "INDIVIDUAL" || value === "TEAM" ? value : null;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object") throw new Error("Unreadable plan");
  return value as Record<string, unknown>;
};

export async function readPlanSale(token: string, platform: "ios" | "android"): Promise<PlanSale> {
  try {
    // The first names every plan in our records, the second a plan from before them and the web subscription itself.
    const [ours, web] = (await Promise.all([api.getIapEntitlement(token), api.billingSubscription(token)])).map(record);
    const tier = paidTier(ours!.effectiveTier);
    if (!tier && ours!.effectiveTier !== null) throw new Error("Unreadable plan");
    if (tier) {
      const { provider, expiresAt } = ours!;
      const grace = ours!.status === "in_grace_period";
      const ends = !grace && ours!.autoRenew === false && typeof expiresAt === "string" && Date.parse(expiresAt) > Date.now();
      return {
        kind: "paid", tier, grace, endsAt: ends ? expiresAt as string : null,
        place: provider === OWN_STORE[platform] ? "store" : provider === "stripe" ? "web"
          : provider === "apple" || provider === "google" ? "other-store" : "unknown",
      };
    }
    // Stripe answered and does not know the subscription on record: asking again does not help.
    if (web!.subscriptionUnknown === true) return { kind: "support" };
    if (typeof web!.plan !== "string" || web!.subscription === undefined || web!.subscriptionUnread === true) throw new Error("Unreadable plan");
    const status = web!.subscription === null ? null : record(web!.subscription).status;
    if (status !== null && typeof status !== "string") throw new Error("Unreadable plan");
    const old = paidTier(web!.plan);
    if (status !== null && WEB_RUNNING.includes(status)) {
      return { kind: "paid", tier: old, place: "web", grace: status === "past_due" || status === "unpaid", endsAt: null };
    }
    if (old) return { kind: "paid", tier: old, place: "unknown", grace: false, endsAt: null };
    // A store still tries to collect the last payment, maybe from a colleague: with the money that plan is back.
    const { paymentRetry: retry, storeHoldEndsAt: until } = ours!;
    const freeFrom = typeof until === "string" && Date.parse(until) > Date.now() ? { freeFrom: until } : {};
    if (retry === "apple" || retry === "google") {
      return { kind: "paid", tier: null, place: retry === OWN_STORE[platform] ? "store" : "other-store", grace: true, endsAt: null, ...freeFrom };
    }
    if (ours!.storePlanPaused === "google") {
      return { kind: "paid", tier: null, place: platform === "android" ? "store" : "other-store", grace: false, endsAt: null, ...freeFrom };
    }
    return (ours!.hasManualReview === true && ours!.manualReviewEnded !== true) || ours!.unrecordedPlan === true ? { kind: "support" } : { kind: "open" };
  } catch {
    return { kind: "unread" };
  }
}

/** What a refusal (409) of a purchase means for the sale. Servers before these codes send none. */
export function refusedSale(error: unknown): PlanSale {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (code === "APPLE_SEAT_NOT_A_PURCHASE") return { kind: "given-seat" };
  if (code === "GOOGLE_PURCHASE_REPLACED") return { kind: "replaced" };
  if (code === "IAP_NOT_ELIGIBLE") return { kind: "support" };
  return { kind: "other-account" };
}
