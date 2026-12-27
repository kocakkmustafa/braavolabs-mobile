/**
 * EK4-04: buying and changing the number of Team seats in the iPhone app. Build flag EXPO_PUBLIC_TEAM_SEATS, OFF; the
 * server has its own switch TEAM_SEATS and answers 404 while that is off. docs/team-seats.md
 *
 * The App Store sells and names the price, our server counts. The phone never turns a purchase into seats: every number
 * shown as bought is the server's answer.
 */
import { api, ApiError } from "./api";
import { acquireIapOperation, isIapVerifyResponse, legacyRestorePlanForProduct, releaseIapOperation } from "./iap";
import { begunByOther } from "./openPurchases";
import { buySeats, finishSeatSale, readStoreChains, type StoreChain } from "./teamSeatsNative";

export const TEAM_SEAT_PRODUCTS = ["com.braavolabs.team.monthly", "com.braavolabs.team.yearly"] as const;
/** The App Store sells a group of 2 to 100 people; one person is the Individual plan. */
export const MIN_SEATS = 2;
export const MAX_SEATS = 100;

export function teamSeatsEnabled(platform: string): boolean {
  return platform === "ios" && process.env.EXPO_PUBLIC_TEAM_SEATS === "1";
}

const STATES = ["team-active", "team-ending", "team-grace", "team-legacy", "not-team"] as const;
export interface SeatView {
  state: (typeof STATES)[number];
  /** Bought seats that can be used; null = the server does not know the number. */
  capacity: number | null;
  /** The number bought on the web, or null. */
  stripeQuantity: number | null;
  members: { id: string; seat: "active" | "suspended" | "none"; purchaser: boolean }[];
  /** Subscriptions that give Team now; `capacity` is their sum. */
  teamPurchases: number;
  /** The workspace pays for a plan that GET /billing/iap/entitlement does not name. */
  unrecordedPlan: boolean;
  /** After asking for a new count: subscriptions the server could not read. Their number is an old one. */
  unread: number;
}

/** GET /billing/seats. null = this person may not manage seats, so nothing is offered. */
export function parseSeatView(raw: unknown): SeatView | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const count = (n: unknown) => n === null || (Number.isSafeInteger(n) && (n as number) >= 0);
  if (!STATES.includes(v.state) || !count(v.capacity)) throw new Error("Unreadable seats");
  if (v.members === undefined) return null;
  const unread = v.unread ?? 0;
  if (!Number.isSafeInteger(unread) || !count(v.stripeQuantity) || typeof v.unrecordedPlan !== "boolean" ||
    !Number.isSafeInteger(v.teamPurchases) || v.teamPurchases < 0 || !Array.isArray(v.members) || !v.members.every((m: any) =>
    m && typeof m.id === "string" && ["active", "suspended", "none"].includes(m.seat) && typeof m.purchaser === "boolean")) {
    throw new Error("Unreadable seats");
  }
  return { state: v.state, capacity: v.capacity, stripeQuantity: v.stripeQuantity, unrecordedPlan: v.unrecordedPlan, teamPurchases: v.teamPurchases, unread,
    members: v.members.map((m: any) => ({ id: m.id, seat: m.seat, purchaser: m.purchaser })) };
}

export type SeatBlock = "elsewhere" | "paid" | "buyer" | "unlinked" | "grace" | "unclear" | "uncounted";
export type SeatChoice =
  | { kind: "buy"; products: readonly string[]; min: number; suggested: number }
  | { kind: "change"; products: readonly string[]; min: number; suggested: number }
  | { kind: "blocked"; reason: SeatBlock };

const isTeam = (productId: string) =>
  (TEAM_SEAT_PRODUCTS as readonly string[]).includes(productId) || legacyRestorePlanForProduct(productId) === "TEAM";

export interface PaidPlan { tier: string; provider: string | null }
/** The plan this workspace pays for now, whoever bought it and wherever; null = none. */
export async function readPaidPlan(token: string): Promise<PaidPlan | null> {
  const now = await api.getIapEntitlement(token) as Partial<Record<"effectiveTier" | "provider" | "hasManualReview" | "manualReviewEnded" | "paymentRetry" | "storePlanPaused", unknown>> | null;
  // An old plan that only our support can place is paid too, and so is one whose payment or pause a store will end.
  if (now?.effectiveTier === null) {
    return (now.hasManualReview === true && now.manualReviewEnded !== true) || now.paymentRetry || now.storePlanPaused ? { tier: "MANUAL_REVIEW", provider: null } : null;
  }
  if (typeof now?.effectiveTier !== "string") throw new Error("Unreadable plan");
  return { tier: now.effectiveTier, provider: typeof now.provider === "string" ? now.provider : null };
}

/**
 * What this person can do with this Apple account. A second subscription beside a paid one is never offered; only an
 * Individual plan of this same Apple account can be replaced by the store.
 */
export function seatChoice(view: SeatView, chains: readonly StoreChain[], userId: string, paid: PaidPlan | null): SeatChoice {
  const blocked = (reason: SeatBlock): SeatChoice => ({ kind: "blocked", reason });
  const own = chains.filter(c => c.active && isTeam(c.productId));
  const buyers = view.members.filter(m => m.purchaser);
  if (view.state === "not-team") {
    if (own.length) return blocked("unlinked");
    if (view.unrecordedPlan) return blocked("paid");
    const ownIndividual = paid?.tier === "INDIVIDUAL" && paid.provider === "apple" &&
      chains.some(c => c.active && legacyRestorePlanForProduct(c.productId) === "INDIVIDUAL");
    if (paid && !ownIndividual) return blocked("elsewhere");
    return { kind: "buy", products: TEAM_SEAT_PRODUCTS, min: MIN_SEATS,
      suggested: Math.min(MAX_SEATS, Math.max(MIN_SEATS, view.members.length)) };
  }
  if (view.stripeQuantity !== null || view.state === "team-legacy") return blocked("elsewhere");
  if (view.teamPurchases > 1 || buyers.length > 1 || own.length > 1) return blocked("unclear");
  if (buyers.length === 1 && buyers[0]!.id !== userId) return blocked("buyer");
  if (!own.length) return blocked("elsewhere");
  if (view.state === "team-grace") return blocked("grace");
  const productId = own[0]!.productId;
  if (!(TEAM_SEAT_PRODUCTS as readonly string[]).includes(productId)) return blocked("unclear");
  // The store wants the new total, so the total of now must be known.
  if (view.capacity === null) return blocked("uncounted");
  const min = Math.max(MIN_SEATS, view.capacity + 1);
  return { kind: "change", products: [productId], min, suggested: min };
}

export type SeatOutcome =
  | "done" | "counting"                       // bought and confirmed by the server; "counting" = the new number is not there yet
  | "unconfirmed" | "unlinked"                // the store took the purchase, the server has not confirmed it / refused to link it
  | "pending" | "unknown"                     // waits for approval / nobody can say
  | "cancelled" | "refused" | "changed" | "not-checked" | "check-failed" | "other-account" | "given-seat"; // nothing was bought

/** After these the store may hold a purchase of ours: buying again waits until the person had the seats counted anew. */
export const HOLD: readonly SeatOutcome[] = ["counting", "unconfirmed", "unlinked", "pending", "unknown"];
/** Per account, so that leaving the screen does not open the buy button again. */
export const heldOutcomes = new Map<string, SeatOutcome>();

/** Old purchases the server could not check at the last try, per account. */
const failedChecks = new Set<string>();
/**
 * Trying later helps when nobody answered or the server had a bad moment (also an answer nobody can read: status 500).
 * It does not when the server refused this purchase, or fails on the same one again: then only support can help.
 */
function checkFailure(status: number, chainKey: string, code?: string): SeatOutcome {
  if (status === 409) return code === "APPLE_SEAT_NOT_A_PURCHASE" ? "given-seat" : "other-account";
  if (status < 400 || [401, 408, 425, 429].includes(status)) return "not-checked";
  const again = failedChecks.has(chainKey);
  failedChecks.add(chainKey);
  return status < 500 || again ? "check-failed" : "not-checked";
}

export interface SeatPurchase {
  token: string;
  userId: string;
  tenantId: string | null;
  /** What the person saw on the screen: a first purchase or a change. */
  kind: "buy" | "change";
  productId: string;
  seats: number;
  /** Throws when the screen or the account that asked is gone. Never asked again once the store may have charged. */
  checkDispatch: () => void;
}

export async function purchaseTeamSeats(input: SeatPurchase): Promise<{ outcome: SeatOutcome; view: SeatView | null }> {
  const { token, userId, tenantId, kind, productId, seats, checkDispatch } = input;
  const nothing = (outcome: SeatOutcome, view: SeatView | null = null) => ({ outcome, view });
  acquireIapOperation("purchase");
  try {
    // Before any money: a purchase continues the chain this Apple account already has, also an ended one. If that
    // chain belongs to another account of ours, the seats would go there, so the server is asked first.
    let view: SeatView | null;
    try {
      const chains = await readStoreChains();
      checkDispatch();
      for (const chain of chains) {
        const chainKey = `${userId}:${chain.transactionId}`;
        // Begun on this phone by somebody else and never linked: it stays theirs.
        if (chain.active && await begunByOther(chain.productId, [], tenantId ? { tenantId, userId } : undefined)) return nothing("other-account");
        let known: unknown;
        try {
          known = await api.verifyIap(token, { provider: "apple", receipt: chain.transactionId, productId: chain.productId });
        } catch (error) {
          checkDispatch();
          return nothing(error instanceof ApiError ? checkFailure(error.status, chainKey, error.code) : checkFailure(0, chainKey));
        }
        checkDispatch();
        if (!isIapVerifyResponse(known)) return nothing(checkFailure(500, chainKey));
        if (known.outcome === "manual_review") return nothing("check-failed");
        failedChecks.delete(chainKey);
      }
      const paid = await readPaidPlan(token);
      checkDispatch();
      // A change names the new total, so it needs a count of this moment; an old number could be below the real one.
      view = parseSeatView(await (kind === "change" ? api.refreshTeamSeats(token) : api.teamSeats(token)));
      checkDispatch();
      if (view?.unread) return nothing("not-checked", view);
      const choice = view && seatChoice(view, chains, userId, paid);
      if (!choice || choice.kind === "blocked" || choice.kind !== kind || !choice.products.includes(productId) ||
          !Number.isSafeInteger(seats) || seats < choice.min || seats > MAX_SEATS) return nothing("changed", view);
    } catch {
      checkDispatch();
      return nothing("not-checked");
    }

    const sale = await buySeats(productId, seats);
    if (sale.outcome !== "purchased") return nothing(sale.outcome, view);
    try {
      const verified = await api.verifyIap(token, { provider: "apple", receipt: sale.transactionId, productId: sale.productId });
      if (!isIapVerifyResponse(verified) || verified.outcome !== "granted" || verified.receiptTier !== "TEAM") return nothing("unconfirmed");
    } catch (error) {
      return nothing(error instanceof ApiError && error.status === 409 ? "unlinked" : "unconfirmed");
    }
    await finishSeatSale(sale.transactionId);
    try {
      let counted = parseSeatView(await api.teamSeats(token));
      if (counted && (counted.capacity ?? 0) < seats) counted = parseSeatView(await api.refreshTeamSeats(token));
      return { outcome: counted && (counted.capacity ?? 0) >= seats ? "done" : "counting", view: counted };
    } catch {
      return nothing("counting");
    }
  } finally {
    releaseIapOperation("purchase");
  }
}
