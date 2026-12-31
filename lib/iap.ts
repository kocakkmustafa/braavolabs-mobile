/**
 * In-App Purchase wrapper — direct StoreKit 2 (iOS) + Play Billing
 * (Android) via `expo-iap`. No middleware.
 *
 * Flow:
 *   1. `requestPurchase` triggers the native purchase sheet.
 *   2. On success we get back the store's transaction identifier
 *      (transactionId on iOS, purchaseToken on Android).
 *   3. We POST it to /api/v1/billing/iap/verify so the backend
 *      verifies with Apple's App Store Server API / Google's Play
 *      Developer API before flipping the user's plan. The backend is
 *      the source of truth — a jailbroken device can fake a StoreKit
 *      response, but it can't forge a signed Apple/Google verification.
 *   4. `finishTransaction` acknowledges the purchase. Google
 *      auto-refunds within 3 days if the buyer is never acknowledged;
 *      iOS handles auto-renewable subs automatically but calling
 *      finishTransaction is the documented best-practice.
 *
 * Migrated from `react-native-iap@12` (2026-07-30). That library was
 * archived and pinned Play Billing 7.0.0 through a parameterless
 * `enablePendingPurchases()` that Billing 8 removed — and Google
 * requires Billing 8+ for every update from 2026-08-31. expo-iap
 * resolves the native side through OpenIAP (`openiap-google` →
 * `com.android.billingclient:billing:9.1.0`).
 *
 * The native module is still loaded lazily so app boot doesn't block on
 * StoreKit / Play Billing initialisation. In Expo Go (no native code)
 * the import fails and the status flips to UNAVAILABLE — the Plans
 * screen renders an empty state in that case.
 */

import type { Purchase, ProductSubscription } from "expo-iap";

import { ANDROID_IAP_ENABLED, SILENT_RESTORE_ENABLED } from "./iapConfig";
import {
  api,
  type CanonicalPaidPlan,
  type IapVerifyResponse,
} from "./api";
import {
  askedForPurchase, askedHere, begunByOther, finishPurchase, forgetPurchase, openPurchaseOf, rememberPurchase, type PurchaseOwner,
} from "./openPurchases";
import { accountTokenOf, carriedOwner, purchaseAccountToken } from "./purchaseAccount";
import { PlanNotForSaleError, readPlanSale, refusedSale, type PlanSale } from "./planSale";

function isCanonicalPaidTier(value: unknown): value is CanonicalPaidPlan {
  return value === "INDIVIDUAL" || value === "TEAM";
}

/**
 * Subscription SKUs that match the product identifiers configured in
 * App Store Connect (iOS) and Play Console (Android). Both stores
 * MUST use the same identifier set, and the server's tier mapping in
 * /billing/iap/verify must agree.
 *
 * Strict new-sale snapshot: Individual monthly only. Team and historical
 * product IDs remain restore-only and are never fetched for sale.
 */
export const NEW_SALE_SUBSCRIPTION_SKUS = [
  "com.braavolabs.individual.monthly",
] as const;

export const LEGACY_SUBSCRIPTION_SKU_MAP: Readonly<Record<string, "INDIVIDUAL" | "TEAM" | "MANUAL_REVIEW">> = {
  "com.braavolabs.creator.monthly": "INDIVIDUAL",
  "com.braavolabs.creator.yearly": "INDIVIDUAL",
  "com.braavolabs.pro.monthly": "TEAM",
  "com.braavolabs.pro.yearly": "TEAM",
  "com.braavolabs.business.monthly": "MANUAL_REVIEW",
  "com.braavolabs.business.yearly": "MANUAL_REVIEW",
  "com.braavolabs.enterprise.monthly": "MANUAL_REVIEW",
  "com.braavolabs.enterprise.yearly": "MANUAL_REVIEW",
};

export type IapStatus = "READY" | "UNAVAILABLE" | "INITIALIZING";

export interface RestoreResult {
  effectiveTier: CanonicalPaidPlan | null;
  manualReviewCases: string[];
  finishPending: boolean;
  retryRequired: boolean;
  attentionRequired: boolean;
  /** The store lists a purchase that is not paid yet. */
  purchasePending?: boolean;
  /** A purchase was begun on this phone by another person or in another workspace; it was left alone. */
  otherOwner?: boolean;
  /** The store account has a seat in another team's plan. */
  givenSeat?: boolean;
}

export interface OfferingPackage {
  identifier: string;
  productId: string;
  priceLabel: string;
  period: "monthly";
  tier: "INDIVIDUAL";
  /**
   * Android only — the Play Billing base-plan offer token, required
   * when calling requestPurchase. iOS doesn't use this.
   *
   * Note the asymmetry in expo-iap: reading it off a product gives
   * `offerTokenAndroid`, but the purchase request expects `offerToken`.
   */
  offerToken?: string;
}

/**
 * The value the backend's /billing/iap/verify expects in `receipt`.
 *
 * iOS: the StoreKit **transactionId** — never a base64 receipt blob.
 * The backend is configured with the App Store Server API
 * (APPLE_ISSUER_ID set, and no APPLE_SHARED_SECRET, so the legacy
 * /verifyReceipt path is unavailable). It looks the purchase up via
 * `GET /inApps/v1/subscriptions/{transactionId}`. Sending a receipt blob
 * made the Server API treat it as a transaction id and 404, which App
 * Review saw as an error after tapping Subscribe (Guideline 2.1(b)).
 *
 * StoreKit 2 (which expo-iap uses) has no receipt blob at all, so that
 * failure mode is now structurally impossible: `PurchaseIOS.transactionId`
 * is non-optional. `originalTransactionIdentifierIOS` stays as fallback.
 * Android: the Play purchaseToken (unchanged).
 */
function receiptForVerify(
  tx: Purchase,
  platform: "ios" | "android",
): string | undefined {
  if (platform === "android") return tx.purchaseToken ?? undefined;
  // `Purchase` is a union but NOT discriminated: both members type
  // `platform` as the full `IapPlatform` ('ios' | 'android'), so
  // Extract<> collapses to never. `transactionId` is present on both
  // members (required on iOS), so union access is safe; the iOS-only
  // fallback needs a structural read.
  const original = (tx as { originalTransactionIdentifierIOS?: string | null })
    .originalTransactionIdentifierIOS;
  return tx.transactionId ?? original ?? undefined;
}

let initialized: Promise<boolean> | null = null;

let listenersAttached = false;
const androidOfferTokens = new Map<string, string>();
// A unique controller identifies each background owner, even across sign-ins.
type IapOperation = "purchase" | "restore" | AbortController;
let activeIapOperation: IapOperation | null = null;
const PURCHASE_EVENT_TIMEOUT_MS = 120_000;
const IOS_RESTORE_READ_TIMEOUT_MS = 30_000;
const FINISH_TIMEOUT_MS = 10_000;
const NOTE_TIMEOUT_MS = 2_000;
const SALE_READ_TIMEOUT_MS = 5_000;
const purchaseRestartRequired = new Set<string>();

type IapModule = typeof import("expo-iap");
type PurchaseResult = {
  receiptTier: "INDIVIDUAL";
  effectiveTier: CanonicalPaidPlan | null;
  expiresAt: string;
};

type PendingPurchase = {
  authToken: string;
  platform: "ios" | "android";
  expectedProductId: string;
  expectedTier: OfferingPackage["tier"];
  owner: PurchaseOwner | undefined;
  begunAt: number;
  processing: boolean;
  eventTimeout: ReturnType<typeof setTimeout> | null;
  dispatchSettled: boolean;
  userSettled: boolean;
  operationReleased: boolean;
  resolve: (result: PurchaseResult) => void;
  reject: (error: Error) => void;
};

/**
 * A native store sheet is process-global, so only one foreground purchase can
 * own listener events at a time. Background StoreKit/Play events intentionally
 * have no owner here: without an authenticated request we must preserve them
 * for a later restore rather than silently finish an unverified transaction.
 */
let pendingPurchase: PendingPurchase | null = null;

export function acquireIapOperation(operation: "purchase" | "restore"): void {
  const previous = activeIapOperation;
  if (typeof previous === "string") {
    throw new Error("An IAP operation is already in progress");
  }
  // Claim the foreground slot before aborting a best-effort background read.
  activeIapOperation = operation;
  previous?.abort();
}

export function releaseIapOperation(operation: IapOperation): void {
  if (activeIapOperation === operation) activeIapOperation = null;
}

async function loadIap(): Promise<IapModule> {
  return import("expo-iap");
}

// Only native checkout failures carry store cancellation semantics. Normalize
// the Expo code and its legacy equivalent before discarding native metadata.
function checkoutError(error: unknown): unknown {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const message = error && typeof error === "object" && "message" in error ? error.message : undefined;
  const legacyCancel = code === undefined && typeof message === "string" &&
    /^(user|purchase) cancell?ed$/i.test(message.trim());
  if (code === "user-cancelled" || code === "E_USER_CANCELLED" || legacyCancel) {
    return Object.assign(new Error("User cancelled"), { code: "user-cancelled" });
  }
  // Ask to Buy, or a bank that wants another step: neither bought nor refused.
  if (code === "deferred-payment") return new PlanNotForSaleError({ kind: "pending", asked: true });
  // The store hands over a plain object; without its code nobody can tell a sheet that never sold from a lost payment.
  if (typeof code === "string" && !(error instanceof Error)) return Object.assign(errorFromUnknown(error, "Purchase failed"), { code });
  return error;
}

function errorFromUnknown(error: unknown, fallback: string): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) return new Error(message);
  }
  return new Error(fallback);
}

function clearPurchaseEventTimeout(request: PendingPurchase): void {
  if (request.eventTimeout === null) return;
  clearTimeout(request.eventTimeout);
  request.eventTimeout = null;
}

function purchaseOperationKey(
  platform: "ios" | "android",
  productId: string,
): string {
  return `${platform}:${productId}`;
}

function maybeReleasePurchaseOperation(request: PendingPurchase): void {
  if (
    request.operationReleased ||
    !request.userSettled ||
    !request.dispatchSettled
  ) {
    return;
  }
  request.operationReleased = true;
  releaseIapOperation("purchase");
}

function rejectPending(request: PendingPurchase, error: unknown, fallback: string): void {
  if (pendingPurchase !== request) return;
  clearPurchaseEventTimeout(request);
  pendingPurchase = null;
  request.userSettled = true;
  request.reject(errorFromUnknown(error, fallback));
  maybeReleasePurchaseOperation(request);
}

function resolvePending(request: PendingPurchase, result: PurchaseResult): void {
  if (pendingPurchase !== request) return;
  clearPurchaseEventTimeout(request);
  pendingPurchase = null;
  request.userSettled = true;
  request.resolve(result);
  maybeReleasePurchaseOperation(request);
}

export function isIapVerifyResponse(value: unknown): value is IapVerifyResponse {
  if (!value || typeof value !== "object") return false;
  const response = value as Record<string, unknown>;
  const effectiveTier = response.effectiveTier;
  if (effectiveTier !== null && !isCanonicalPaidTier(effectiveTier)) return false;

  const hasReviewCaseId = Object.prototype.hasOwnProperty.call(response, "reviewCaseId");
  const liveStatus = response.providerStatus === "active" || response.providerStatus === "in_grace_period";
  const expiresAt = response.expiresAt;
  const expiryTime = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  const hasLiveExpiry = Number.isFinite(expiryTime) && expiryTime > Date.now();

  if (response.outcome === "granted") {
    return (
      isCanonicalPaidTier(response.receiptTier) &&
      liveStatus &&
      hasLiveExpiry &&
      !hasReviewCaseId
    );
  }

  if (response.outcome === "manual_review") {
    return (
      response.receiptTier === null &&
      liveStatus &&
      hasLiveExpiry &&
      typeof response.reviewCaseId === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(response.reviewCaseId)
    );
  }

  if (response.outcome === "inactive") {
    return (
      (response.receiptTier === null || isCanonicalPaidTier(response.receiptTier)) &&
      response.providerStatus === "inactive" &&
      (expiresAt === null || typeof expiresAt === "string") &&
      !hasReviewCaseId
    );
  }

  return false;
}

function purchaseMatchesRequest(purchase: Purchase, request: PendingPurchase): boolean {
  return (
    purchase.productId === request.expectedProductId &&
    (purchase as { platform?: unknown }).platform === request.platform
  );
}

function purchaseErrorMatchesRequest(error: unknown, request: PendingPurchase): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  const hasProductId = Object.prototype.hasOwnProperty.call(record, "productId");
  const hasProductIds = Object.prototype.hasOwnProperty.call(record, "productIds");
  if (!hasProductId && !hasProductIds) return false;

  const productIds: string[] = [];
  if (typeof record.productId === "string") productIds.push(record.productId);
  if (Array.isArray(record.productIds)) {
    productIds.push(...record.productIds.filter((value): value is string => typeof value === "string"));
  }
  return productIds.includes(request.expectedProductId);
}

const isUnpaid = (purchase: Purchase) => (purchase as { purchaseState?: unknown }).purchaseState === "pending";

/** A purchase that is over gives nobody a plan: what it carries does not keep it from the server, which knows its chain. */
const isOver = (purchase: Purchase) => Number((purchase as { expirationDateIOS?: number | null }).expirationDateIOS ?? Infinity) < Date.now();

/**
 * Somebody else's than `owner`, so it is not told to the server for `owner`: as the purchase itself says, else as begun
 * on this phone.
 */
async function isForeign(purchase: Purchase, owner: PurchaseOwner | undefined): Promise<boolean> {
  const carried = carriedOwner(purchase, owner);
  if (carried === "own") return false;
  if (carried === "other" && !isOver(purchase)) return true;
  return begunByOther(
    purchase.productId, [(purchase as { originalTransactionDateIOS?: number | null }).originalTransactionDateIOS, purchase.transactionDate], owner,
  ).catch(() => false);
}

/** Ends of the store sheet after which nothing can have been paid. A network or purchase error is none of them. */
const NOTHING_BOUGHT = ["user-cancelled", "item-unavailable", "sku-not-found", "billing-unavailable", "iap-not-available", "feature-not-supported"];

const otherOwnerSale = (purchase: Purchase): PlanSale => ({ kind: "other-owner", ...(isUnpaid(purchase) ? { waiting: true } : {}) });

async function handlePurchaseUpdate(
  IAP: IapModule,
  request: PendingPurchase,
  purchase: Purchase,
): Promise<void> {
  try {
    if (purchase.productId !== request.expectedProductId) {
      throw new Error("Store purchase does not match the active request");
    }
    // Google reports a purchase before it is paid (cash, a slow bank). No money, no plan; the server is asked once it is.
    if (isUnpaid(purchase)) throw new PlanNotForSaleError({ kind: "pending" });
    // The store also reports here what somebody else began earlier and what is paid only now. Asked only about a purchase
    // from long before this request, so nothing on the disk stands between a person and what they just paid, a phone with a
    // wrong clock included. What was begun in the last day is seen before the sheet opens: listed by the store, or asked for.
    // What the purchase itself says is on no disk and has no clock, so it counts at once.
    const mayBeForeign = carriedOwner(purchase, request.owner) !== null || Number(purchase.transactionDate) < request.begunAt - 86_400_000;
    if (mayBeForeign && await isForeign(purchase, request.owner)) {
      throw new PlanNotForSaleError({ kind: "other-owner" });
    }

    const receipt = receiptForVerify(purchase, request.platform);
    if (!receipt) {
      throw new Error(
        `${request.platform} purchase succeeded but the store didn't return a transaction id. Please retry or restore purchases.`,
      );
    }

    const verified = await api.verifyIap(request.authToken, {
      provider: request.platform === "ios" ? "apple" : "google",
      receipt,
      productId: request.expectedProductId,
    });

    if (
      !isIapVerifyResponse(verified) ||
      verified.outcome !== "granted" ||
      verified.receiptTier !== request.expectedTier
    ) {
      throw new Error("Purchase verification did not return a matching granted entitlement");
    }

    // An error event may have settled this request while verification was in
    // flight. Never finish a transaction after its authenticated owner is gone.
    if (pendingPurchase !== request) return;

    await IAP.finishTransaction({ purchase, isConsumable: false });
    resolvePending(request, {
      receiptTier: verified.receiptTier,
      effectiveTier: verified.effectiveTier,
      expiresAt: verified.expiresAt,
    });
  } catch (error) {
    rejectPending(request, error, "Purchase verification failed");
  }
}

/**
 * Global purchase listeners.
 *
 * `requestPurchase` is dispatch-only in expo-iap. Its actual outcome arrives
 * here. Only the exact event owned by the active authenticated request may be
 * verified and finished; ownerless background events remain in the store queue
 * for the next authenticated restore.
 *
 * `purchaseErrorListener` is new with the expo-iap migration. Without it
 * a native-side failure (user cancel, network drop, Ask-to-Buy denial)
 * has nowhere to surface; draining it keeps the queue clean and gives
 * us one place to see why a purchase never completed.
 *
 * Listener failures are logged with constant redacted codes. The success
 * listener is required for readiness; the error listener is optional because
 * the bounded event timeout still releases requests when it is unavailable.
 */
function attachListeners(IAP: IapModule): boolean {
  if (listenersAttached) return true;
  try {
    IAP.purchaseUpdatedListener((purchase) => {
      const request = pendingPurchase;
      if (!request || !purchaseMatchesRequest(purchase, request) || request.processing) return;
      clearPurchaseEventTimeout(request);
      request.processing = true;
      void handlePurchaseUpdate(IAP, request, purchase);
    });
  } catch {
    console.warn("[iap] purchase_updated_listener_attach_failed");
    return false;
  }
  listenersAttached = true;

  try {
    IAP.purchaseErrorListener((error) => {
      const request = pendingPurchase;
      if (!request || request.processing || !purchaseErrorMatchesRequest(error, request)) return;
      rejectPending(request, checkoutError(error), "Purchase failed");
    });
  } catch {
    console.warn("[iap] purchase_error_listener_attach_failed");
  }
  return true;
}

// After UNAVAILABLE, only a failed connection allows another attempt.
// Module and listener failures remain cached until the app restarts.
export function canRetryIapConnection(): boolean {
  return initialized === null;
}

export async function ensureIapReady(platform: "ios" | "android"): Promise<IapStatus> {
  // Android sales are off (lib/iapConfig.ts): never open a Play Billing
  // connection. Every caller already handles UNAVAILABLE.
  if (platform === "android" && !ANDROID_IAP_ENABLED) return "UNAVAILABLE";
  if (!initialized) {
    initialized = (async () => {
      // A missing native module stays unavailable for this app instance.
      const IAP = await loadIap().catch(() => null);
      if (!IAP) return false;

      let connected: boolean;
      try {
        connected = await IAP.initConnection();
      } catch {
        connected = false;
      }
      if (connected !== true) {
        // No listeners were attached. Only the next caller may retry, and
        // callers already waiting on this attempt all see UNAVAILABLE.
        initialized = null;
        return false;
      }
      // Cache listener failures too. A partial registration must not be repeated.
      return attachListeners(IAP);
    })();
  }
  const ok = await initialized;
  return ok ? "READY" : "UNAVAILABLE";
}

/**
 * Fetch the active subscription products from the store. Each product
 * is mapped onto an `OfferingPackage`; mismatched SKUs are dropped
 * rather than throwing so a single misconfigured product can't blank
 * the Plans screen.
 */
export async function listOfferings(platform: "ios" | "android"): Promise<OfferingPackage[]> {
  const status = await ensureIapReady(platform);
  if (status !== "READY") return [];

  try {
    const IAP = await loadIap();
    if (platform === "android") {
      androidOfferTokens.delete(NEW_SALE_SUBSCRIPTION_SKUS[0]);
    }
    const subs = await IAP.fetchProducts({
      skus: [...NEW_SALE_SUBSCRIPTION_SKUS],
      type: "subs",
    });

    let includedApprovedProduct = false;
    return (subs ?? []).flatMap((s): OfferingPackage[] => {
      try {
        const sub = s as ProductSubscription;
        // expo-iap products key on `id`, not the old `productId`.
        const productId = sub.id;
        if (productId !== NEW_SALE_SUBSCRIPTION_SKUS[0] || includedApprovedProduct) return [];
        const tier = tierFromProduct(productId);
        const period = detectPeriod(productId);

        if (platform === "android") {
          const android = sub as Extract<ProductSubscription, { platform: "android" }>;
          const offer = android.subscriptionOffers?.find(
            (candidate) =>
              typeof candidate.offerTokenAndroid === "string" &&
              candidate.offerTokenAndroid.trim().length > 0 &&
              typeof candidate.displayPrice === "string" &&
              candidate.displayPrice.trim().length > 0,
          );
          if (!offer) return [];
          const rawOfferToken = offer.offerTokenAndroid;
          if (typeof rawOfferToken !== "string") return [];
          const offerToken = rawOfferToken.trim();
          const priceLabel = offer.displayPrice.trim();
          androidOfferTokens.set(productId, offerToken);
          includedApprovedProduct = true;
          return [
            {
              identifier: productId,
              productId,
              priceLabel,
              period,
              tier,
              // Read side is `offerTokenAndroid`; request side wants `offerToken`.
              offerToken,
            },
          ];
        }

        const priceLabel = sub.displayPrice?.trim() ?? "";
        if (!priceLabel) return [];
        includedApprovedProduct = true;
        return [
          {
            identifier: productId,
            productId,
            priceLabel,
            period,
            tier,
          },
        ];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

function detectPeriod(_productId: string): "monthly" {
  return "monthly";
}

export function tierFromProduct(productId: string): OfferingPackage["tier"] {
  if (productId === "com.braavolabs.individual.monthly") return "INDIVIDUAL";
  throw new Error(`Unknown product id (no tier match): ${productId}`);
}

export function legacyRestorePlanForProduct(
  productId: string,
): "INDIVIDUAL" | "TEAM" | "MANUAL_REVIEW" | null {
  if (productId === "com.braavolabs.individual.monthly") return "INDIVIDUAL";
  if (productId === "com.braavolabs.team.monthly") return "TEAM";
  if (typeof productId !== "string" || !Object.prototype.hasOwnProperty.call(LEGACY_SUBSCRIPTION_SKU_MAP, productId)) return null;
  return LEGACY_SUBSCRIPTION_SKU_MAP[productId] ?? null;
}

/**
 * What this store account already bought from us, ended subscriptions included: a new purchase continues the same
 * chain, and our server gives that chain to the workspace that owns it. So the server is told about each one first.
 * A paid purchase it never heard of is taken up here instead of being sold again.
 */
async function settleEarlierPurchases(
  iap: IapModule, authToken: string, platform: "ios" | "android", checkDispatch?: () => void, owner?: PurchaseOwner,
): Promise<void> {
  const newest = new Map<string, Purchase>();
  let unpaid = false;
  let foreign: PlanSale | null = null;
  try {
    const purchases = await (platform === "ios" ? readIosPurchases(iap, false) : within(iap.getAvailablePurchases(), IOS_RESTORE_READ_TIMEOUT_MS));
    for (const purchase of purchases) {
      const { productId } = purchase;
      if (productId !== "com.braavolabs.team.yearly" && legacyRestorePlanForProduct(productId) === null) continue;
      const { ownershipTypeIOS, originalTransactionIdentifierIOS } = purchase as { ownershipTypeIOS?: string | null; originalTransactionIdentifierIOS?: string | null };
      if (ownershipTypeIOS && /family|shared/i.test(ownershipTypeIOS)) continue;
      if (await isForeign(purchase, owner)) { foreign = otherOwnerSale(purchase); continue; }
      if (isUnpaid(purchase)) { unpaid = true; continue; }
      const receipt = receiptForVerify(purchase, platform);
      if (!receipt) throw new Error("Unreadable store history");
      const chain = (platform === "ios" ? originalTransactionIdentifierIOS : null) ?? receipt;
      const known = newest.get(chain);
      if (!known || Number(purchase.transactionDate ?? 0) > Number(known.transactionDate ?? 0)) newest.set(chain, purchase);
    }
  } catch {
    throw new PlanNotForSaleError({ kind: "unread" });
  }
  if (foreign) throw new PlanNotForSaleError(foreign);
  if (unpaid) throw new PlanNotForSaleError({ kind: "pending" });
  for (const purchase of newest.values()) {
    checkDispatch?.();
    let known: unknown;
    try {
      known = await api.verifyIap(authToken, {
        provider: platform === "ios" ? "apple" : "google", receipt: receiptForVerify(purchase, platform)!, productId: purchase.productId,
      });
    } catch (error) {
      // Signed in as somebody else meanwhile: that is no answer about this workspace.
      checkDispatch?.();
      const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
      if (status === 409) throw new PlanNotForSaleError(refusedSale(error));
      if (isRetryableRestoreError(error)) throw new PlanNotForSaleError({ kind: "unread" });
      // A refusal that stays: a purchase nobody knows and the store calls over stands in nobody's way. The rest is for
      // support, a 400 too: it can mean that this chain has moved on to another plan since.
      const { expirationDateIOS } = purchase as { expirationDateIOS?: number | null };
      if (status === 404 && typeof expirationDateIOS === "number" && expirationDateIOS > 0 && expirationDateIOS < Date.now()) continue;
      throw new PlanNotForSaleError({ kind: "support" });
    }
    if (!isIapVerifyResponse(known)) throw new PlanNotForSaleError({ kind: "unread" });
    if (known.outcome === "manual_review") throw new PlanNotForSaleError({ kind: "support" });
    if (known.outcome === "granted") {
      try { await within(iap.finishTransaction({ purchase, isConsumable: false }), FINISH_TIMEOUT_MS); } catch { console.warn("[iap] earlier_transaction_acknowledgement_failed"); }
    }
  }
}

/** The App Store does not list an Ask to Buy request; only our own note knows of it. */
async function askedSale(platform: "ios" | "android", owner: PurchaseOwner | undefined): Promise<PlanSale | null> {
  const asked = platform === "ios" ? await askedHere(owner).catch(() => null) : null;
  return asked === null ? null : asked === "own" ? { kind: "pending", asked: true } : { kind: "other-owner", waiting: true };
}

/**
 * What the Plans screen shows: the server's answer, and what only this phone knows, a payment the store still waits for
 * or a purchase somebody else began here. Purchase asks all of it again, so a store that is slow here is no answer.
 */
export async function planSaleHere(authToken: string, platform: "ios" | "android", owner: PurchaseOwner | undefined): Promise<PlanSale> {
  const sale = await readPlanSale(authToken, platform);
  if (sale.kind !== "open") return sale;
  const asked = await askedSale(platform, owner);
  if (asked || !initialized) return asked ?? sale;
  const ready = initialized;
  try {
    return await within((async (): Promise<PlanSale> => {
      if (!await ready) return sale;
      const iap = await loadIap();
      let unpaid = false;
      for (const purchase of await (platform === "ios" ? readIosPurchases(iap) : iap.getAvailablePurchases())) {
        if (legacyRestorePlanForProduct(purchase.productId) === null) continue;
        if (await isForeign(purchase, owner)) return otherOwnerSale(purchase);
        if (isUnpaid(purchase)) unpaid = true;
      }
      return unpaid ? { kind: "pending" } : sale;
    })(), SALE_READ_TIMEOUT_MS);
  } catch {
    return sale;
  }
}

/**
 * Purchase a package end-to-end:
 *   0. The server and the store are asked whether this workspace already pays (lib/planSale.ts); then nothing is sold.
 *   1. requestPurchase opens the native StoreKit / Play Billing sheet.
 *   2. The native side returns a Purchase carrying the transaction id.
 *   3. POST receipt → backend → Apple/Google verification → entitlement
 *      row written → plan returned. The mobile UI flips immediately and
 *      the web side picks it up on the next page load.
 *   4. finishTransaction acks the purchase so the user isn't refunded.
 *
 * Returns the verified plan tier + expiry.
 */
export async function purchasePackage(
  authToken: string,
  platform: "ios" | "android",
  pkg: OfferingPackage,
  checkDispatch?: () => void,
  owner?: PurchaseOwner,
): Promise<PurchaseResult> {
  const canonicalTier = "INDIVIDUAL" as const;
  const isApprovedPackage =
    pkg.productId === NEW_SALE_SUBSCRIPTION_SKUS[0] &&
    pkg.tier === canonicalTier &&
    pkg.period === "monthly" &&
    (platform !== "android" ||
      (typeof pkg.offerToken === "string" &&
        pkg.offerToken.trim().length > 0 &&
        androidOfferTokens.has(pkg.productId) &&
        androidOfferTokens.get(pkg.productId) === pkg.offerToken));
  if (!isApprovedPackage) {
    throw new Error("Purchase request does not match the canonical subscription catalog; one-SKU subscription catalog required");
  }
  const operationKey = purchaseOperationKey(platform, pkg.productId);
  if (purchaseRestartRequired.has(operationKey)) {
    throw new Error("Restore purchases and restart the app before starting another purchase");
  }

  let operationRequest: PendingPurchase | null = null;
  let begunNow = false;
  acquireIapOperation("purchase");
  try {
    const status = await ensureIapReady(platform);
    if (status !== "READY") throw new Error("In-app billing is unavailable");
    // Resolve the module before publishing a listener target. Once dispatched,
    // the purchase must settle even if its initiating screen disappears.
    const IAP = await loadIap();
    checkDispatch?.();
    await settleEarlierPurchases(IAP, authToken, platform, checkDispatch, owner);
    checkDispatch?.();
    const sale = await readPlanSale(authToken, platform);
    checkDispatch?.();
    if (sale.kind !== "open") throw new PlanNotForSaleError(sale);
    const asked = await askedSale(platform, owner);
    checkDispatch?.();
    if (asked) throw new PlanNotForSaleError(asked);
    if (pendingPurchase) throw new Error("A purchase is already in progress");
    // Without the note a payment that comes later is still found by Restore, so a full disk does not stop the sale.
    if (owner) begunNow = await within(rememberPurchase(owner, pkg.productId), NOTE_TIMEOUT_MS).catch(() => false);
    checkDispatch?.();
    const account = owner && purchaseAccountToken() ? accountTokenOf(owner) : undefined;

    const bought = await new Promise<PurchaseResult>((resolve, reject) => {
      const request: PendingPurchase = {
        authToken,
        platform,
        expectedProductId: pkg.productId,
        expectedTier: canonicalTier,
        owner,
        begunAt: Date.now(),
        processing: false,
        eventTimeout: null,
        dispatchSettled: false,
        userSettled: false,
        operationReleased: false,
        resolve,
        reject,
      };
      operationRequest = request;
      pendingPurchase = request;

      void (async () => {
        try {
          // Dispatch only. expo-iap delivers success/error through the listeners
          // attached by ensureIapReady; its return payload is not an outcome.
          const dispatch = IAP.requestPurchase(
            platform === "android"
              ? {
                  type: "subs",
                  request: {
                    google: {
                      skus: [pkg.productId],
                      subscriptionOffers: pkg.offerToken
                        ? [{ sku: pkg.productId, offerToken: pkg.offerToken }]
                        : undefined,
                      ...(account ? { obfuscatedAccountId: account } : {}),
                    },
                  },
                }
              : {
                  type: "subs",
                  request: { apple: { sku: pkg.productId, ...(account ? { appAccountToken: account } : {}) } },
                },
          );
          if (pendingPurchase === request && !request.processing) {
            request.eventTimeout = setTimeout(() => {
              purchaseRestartRequired.add(operationKey);
              rejectPending(
                request,
                new Error("Purchase confirmation timed out"),
                "Purchase confirmation timed out",
              );
            }, PURCHASE_EVENT_TIMEOUT_MS);
          }
          await dispatch;
        } catch (error) {
          rejectPending(request, checkoutError(error), "Purchase dispatch failed");
        } finally {
          request.dispatchSettled = true;
          maybeReleasePurchaseOperation(request);
        }
      })();
    });
    if (owner) void finishPurchase(owner).catch(() => undefined);
    return bought;
  } catch (error) {
    // Closed without buying, or never opened. Every other end may still have been paid: the note stays.
    const closed = operationRequest === null || NOTHING_BOUGHT.includes(String((error as { code?: unknown } | null)?.code));
    if (owner && begunNow && closed) void forgetPurchase(owner).catch(() => undefined);
    // Written before anybody can tap again: until it is answered nothing else is sold.
    if (owner && operationRequest && error instanceof PlanNotForSaleError && error.sale.kind === "pending" && error.sale.asked) {
      await within(askedForPurchase(owner, pkg.productId), NOTE_TIMEOUT_MS).catch(() => undefined);
    }
    throw error;
  } finally {
    if (operationRequest === null) {
      releaseIapOperation("purchase");
    } else {
      maybeReleasePurchaseOperation(operationRequest);
    }
  }
}

/**
 * Pick which purchase defines the user's plan when the store reports
 * more than one.
 *
 * This happens more often than it sounds: upgrading monthly → yearly can
 * leave both entitlements live until the old one lapses, and StoreKit
 * replays historical transactions on restore.
 *
 * Every unique receipt is sent to the backend in a stable order. The append-
 * only ledger owns cross-receipt arbitration; mobile never guesses a winner.
 */
export function sortPurchasesForRestore(purchases: Purchase[]): Purchase[] {
  return [...purchases].sort((a, b) => {
    const aDate = Number((a as { transactionDate?: number | string | null }).transactionDate ?? 0);
    const bDate = Number((b as { transactionDate?: number | string | null }).transactionDate ?? 0);
    if (aDate !== bDate) return aDate - bDate;
    const aId = a.transactionId ?? a.purchaseToken ?? "";
    const bId = b.transactionId ?? b.purchaseToken ?? "";
    if (aId !== bId) return aId.localeCompare(bId);
    return (a.productId ?? "").localeCompare(b.productId ?? "");
  });
}

function isRetryableRestoreError(error: unknown): boolean {
  if (!error || typeof error !== "object") return true;
  const status = (error as { status?: unknown }).status;
  if (typeof status !== "number") return true;
  return status === 0 || status >= 500 || status === 408 || status === 429;
}

/**
 * At the start of the app and when it comes back: a purchase this person began in this workspace, whose end the app never saw, is taken up
 * without Restore. Reads the store only when there is such a note. Never syncs the App Store and never sells.
 * True = the server answered about it, so the plan may be another one now.
 */
export async function takeUpOpenPurchase(platform: "ios" | "android", owner: PurchaseOwner, currentToken: () => string | null): Promise<boolean> {
  if (activeIapOperation || !initialized) return false;
  const productId = await openPurchaseOf(owner);
  if (!productId || !await initialized) return false;
  if (activeIapOperation || !currentToken()) return false;
  // A purchase or restore somebody starts meanwhile goes first; the note stays for the next start.
  const controller = new AbortController();
  activeIapOperation = controller;
  const gone = () => controller.signal.aborted || !currentToken();
  try {
    const iap = await loadIap();
    const purchases = await (platform === "ios" ? readIosPurchases(iap) : within(iap.getAvailablePurchases(), IOS_RESTORE_READ_TIMEOUT_MS));
    let answered = false;
    let granted = false;
    for (const purchase of purchases) {
      if (purchase.productId !== productId) continue;
      if (/family|shared/i.test((purchase as { ownershipTypeIOS?: string | null }).ownershipTypeIOS ?? "")) continue;
      if (await isForeign(purchase, owner)) continue;
      const receipt = receiptForVerify(purchase, platform);
      if (isUnpaid(purchase) || !receipt) return false;
      const token = currentToken();
      if (gone() || !token) return false;
      try {
        const known = await api.verifyIap(token, { provider: platform === "ios" ? "apple" : "google", receipt, productId });
        if (!isIapVerifyResponse(known)) return false;
        if (known.outcome === "granted") {
          granted = true;
          // The plan is there; a store that is slow to hear it is no reason to ask our server again each time.
          try { await within(iap.finishTransaction({ purchase, isConsumable: false }), FINISH_TIMEOUT_MS); } catch { console.warn("[iap] late_transaction_acknowledgement_failed"); }
        }
      } catch (error) {
        // Only a refusal of this purchase itself is an answer; Plans and Restore say what it means. A session that ran
        // out, or a purchase the store has not shown our server yet, is asked about again at the next start.
        if (![400, 409, 422].includes((error as { status?: number } | null)?.status ?? 0)) return granted;
      }
      answered = true;
    }
    if (answered && !gone()) await (granted ? finishPurchase(owner) : forgetPurchase(owner));
    return answered;
  } finally {
    releaseIapOperation(controller);
  }
}

/**
 * Join the existing launch connection only. Never retry connection failures,
 * sync the App Store, emit listener events, verify fresh receipts or finish.
 */
export async function recheckOwnedApplePurchases(
  currentToken: () => string | null,
  controller: AbortController,
): Promise<void> {
  if (!SILENT_RESTORE_ENABLED || activeIapOperation || !initialized || controller.signal.aborted) return;
  activeIapOperation = controller;
  const { signal } = controller;
  const cancelled = new Promise<void>(resolve => {
    signal.addEventListener("abort", () => {
      // A new account can start immediately, before the old finally runs.
      releaseIapOperation(controller);
      resolve();
    }, { once: true });
  });
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const ready = await Promise.race([initialized, cancelled]);
    if (!ready || signal.aborted || !currentToken()) return;
    // StoreKit enumeration cannot be cancelled. Drop late results at the
    // signal checks below and abort any in-flight transport immediately.
    await Promise.race([cancelled, recheckActiveChains(currentToken, signal)]);
  } finally {
    clearTimeout(timer);
    releaseIapOperation(controller);
  }
}

async function recheckActiveChains(currentToken: () => string | null, signal: AbortSignal): Promise<void> {
  const IAP = await loadIap();
  if (signal.aborted || !currentToken()) return;
  const purchases = await IAP.getAvailablePurchases({
    onlyIncludeActiveItemsIOS: true,
    alsoPublishToEventListenerIOS: false,
  });
  const seen = new Set<string>();
  for (const purchase of purchases) {
    const token = currentToken();
    if (signal.aborted || !token) return;
    if (purchase?.platform !== "ios" || purchase.store !== "apple" || purchase.purchaseState !== "purchased" ||
        !("originalTransactionIdentifierIOS" in purchase) || purchase.environmentIOS?.toLowerCase() !== "production" ||
        purchase.revocationDateIOS != null || purchase.isUpgradedIOS) continue;
    const { originalTransactionIdentifierIOS: originalId, productId } = purchase;
    if (typeof originalId !== "string" || !/^[0-9]{1,64}$/.test(originalId) || seen.has(originalId)) continue;
    // The server also maps historical Team yearly. Keep it out of new sales
    // and leave the existing manual restore mapping unchanged.
    if (typeof productId !== "string" ||
        (productId !== "com.braavolabs.team.yearly" && !isCanonicalPaidTier(legacyRestorePlanForProduct(productId)))) continue;
    seen.add(originalId);
    const response = await api.restoreOwnedIap(token, originalId, productId, signal);
    if (signal.aborted || !currentToken() || (response?.outcome !== "restored" && response?.outcome !== "skipped")) return;
  }
}

// Only bound the read, never receipt verification or acknowledgement. Native
// enumeration cannot be cancelled. Keep late results out of both the restore
// loop and the foreground purchase listener that may own the next operation.
async function readIosPurchases(iap: IapModule, activeOnly = true): Promise<Purchase[]> {
  return within(
    iap.getAvailablePurchases({ alsoPublishToEventListenerIOS: false, ...(activeOnly ? {} : { onlyIncludeActiveItemsIOS: false }) }),
    IOS_RESTORE_READ_TIMEOUT_MS,
  );
}

async function within<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The store did not answer in time")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Restore Purchases — required by Apple Guideline 3.1.1. Without it
 * App Review rejects the build. Reads the device's existing
 * entitlements (the store issues fresh transactions for already-bought
 * subscriptions) then re-verifies with our backend so the plan
 * reflects on web too.
 */
export async function restorePurchases(
  authToken: string,
  platform: "ios" | "android",
  checkDispatch?: () => void,
  owner?: PurchaseOwner,
): Promise<RestoreResult> {
  acquireIapOperation("restore");
  try {
    return await restorePurchasesLocked(authToken, platform, checkDispatch, owner);
  } finally {
    releaseIapOperation("restore");
  }
}

async function restorePurchasesLocked(
  authToken: string,
  platform: "ios" | "android",
  checkDispatch?: () => void,
  owner?: PurchaseOwner,
): Promise<RestoreResult> {
  const manualReviewCases = new Set<string>();
  let finishPending = false;
  let retryRequired = false;
  let attentionRequired = false;
  let purchasePending = false;
  let otherOwner = false;
  let givenSeat = false;
  let IAP: IapModule | null = null;
  let purchases: Purchase[] = [];

  const status = await ensureIapReady(platform);
  if (status === "READY") IAP = await loadIap().catch(() => null);
  checkDispatch?.();
  if (IAP) {
    try {
      purchases = (platform === "ios"
        ? await readIosPurchases(IAP)
        : await IAP.getAvailablePurchases()) ?? [];
    } catch {
      retryRequired = true;
      console.warn("[iap] restore_store_enumeration_failed");
    }
  } else {
    retryRequired = true;
    console.warn("[iap] restore_store_unavailable");
  }

  if (IAP) {
    const seen = new Set<string>();
    // Keep unknown string SKUs eligible for server resolution on older clients.
    const valid = purchases.filter(p => typeof p?.productId === "string" && p.productId.trim() !== "");
    if (valid.length !== purchases.length) retryRequired = true;
    for (const purchase of sortPurchasesForRestore(valid)) {
      if (await isForeign(purchase, owner)) {
        otherOwner = true;
        continue;
      }
      if (isUnpaid(purchase)) {
        purchasePending = true;
        continue;
      }
      const receipt = receiptForVerify(purchase, platform);
      const productId = purchase.productId;
      if (!receipt || !productId) {
        retryRequired = true;
        console.warn("[iap] restore_receipt_missing_fields");
        continue;
      }

      const replayKey = `${productId}:${receipt}`;
      if (seen.has(replayKey)) continue;
      seen.add(replayKey);

      checkDispatch?.();
      let verification: IapVerifyResponse;
      try {
        verification = await api.verifyIap(authToken, {
          provider: platform === "ios" ? "apple" : "google",
          receipt,
          productId,
        });
      } catch (error) {
        if (isRetryableRestoreError(error)) {
          retryRequired = true;
        } else if (refusedSale(error).kind === "given-seat") {
          givenSeat = true;
        } else {
          attentionRequired = true;
        }
        console.warn("[iap] restore_receipt_verification_failed");
        continue;
      }
      checkDispatch?.();
      if (!isIapVerifyResponse(verification)) {
        retryRequired = true;
        console.warn("[iap] restore_verification_contract_invalid");
        continue;
      }
      if (verification.outcome === "manual_review") {
        manualReviewCases.add(verification.reviewCaseId);
      }
      if (verification.outcome === "granted") {
        try {
          await IAP.finishTransaction({ purchase, isConsumable: false });
        } catch {
          finishPending = true;
          console.warn("[iap] restore_transaction_acknowledgement_failed");
        }
      }
    }
  }

  checkDispatch?.();
  let effectiveTier: CanonicalPaidPlan | null = null;
  try {
    const entitlement = await api.getIapEntitlement(authToken);
    if (isCanonicalPaidTier(entitlement.effectiveTier)) {
      effectiveTier = entitlement.effectiveTier;
    }
  } catch {
    retryRequired = true;
    console.warn("[iap] restore_entitlement_projection_failed");
  }

  checkDispatch?.();
  return {
    effectiveTier,
    manualReviewCases: [...manualReviewCases],
    finishPending,
    retryRequired,
    attentionRequired,
    ...(purchasePending ? { purchasePending } : {}),
    ...(otherOwner ? { otherOwner } : {}),
    ...(givenSeat ? { givenSeat } : {}),
  };
}
