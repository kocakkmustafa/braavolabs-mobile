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

import { api } from "./api";

/**
 * Subscription SKUs that match the product identifiers configured in
 * App Store Connect (iOS) and Play Console (Android). Both stores
 * MUST use the same identifier set, and the server's tier mapping in
 * /billing/iap/verify must agree.
 *
 * Canonical snapshot: Individual monthly + Team monthly. Historical product
 * IDs live in a separate restore-only map and are never fetched for sale.
 */
export const NEW_SALE_SUBSCRIPTION_SKUS = [
  "com.braavolabs.individual.monthly",
  "com.braavolabs.team.monthly",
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
export type RestoreOutcome = "ACTIVE_CANONICAL" | "MANUAL_REVIEW" | "NONE";

export interface OfferingPackage {
  identifier: string;
  productId: string;
  priceLabel: string;
  period: "monthly";
  tier: "INDIVIDUAL" | "TEAM";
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

type IapModule = typeof import("expo-iap");
type PurchaseResult = { planTier: string; expiresAt: string };

type PendingPurchase = {
  authToken: string;
  platform: "ios" | "android";
  expectedProductId: string;
  expectedTier: OfferingPackage["tier"];
  processing: boolean;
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

async function loadIap(): Promise<IapModule> {
  return import("expo-iap");
}

function errorFromUnknown(error: unknown, fallback: string): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) return new Error(message);
  }
  return new Error(fallback);
}

function rejectPending(request: PendingPurchase, error: unknown, fallback: string): void {
  if (pendingPurchase !== request) return;
  pendingPurchase = null;
  request.reject(errorFromUnknown(error, fallback));
}

function resolvePending(request: PendingPurchase, result: PurchaseResult): void {
  if (pendingPurchase !== request) return;
  pendingPurchase = null;
  request.resolve(result);
}

async function handlePurchaseUpdate(
  IAP: IapModule,
  request: PendingPurchase,
  purchase: Purchase,
): Promise<void> {
  try {
    if (purchase.productId !== request.expectedProductId) {
      throw new Error("Store purchase does not match the active request");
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
      restoreOutcomeForVerification(verified) !== "ACTIVE_CANONICAL" ||
      verified.planTier !== request.expectedTier
    ) {
      throw new Error("Purchase verification did not return a matching verified active entitlement");
    }

    // An error event may have settled this request while verification was in
    // flight. Never finish a transaction after its authenticated owner is gone.
    if (pendingPurchase !== request) return;

    await IAP.finishTransaction({ purchase, isConsumable: false });
    resolvePending(request, {
      planTier: verified.planTier,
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
 * All failures are logged quietly — never throws, never blocks app boot.
 */
function attachListeners(IAP: IapModule) {
  if (listenersAttached) return;
  listenersAttached = true;

  try {
    IAP.purchaseUpdatedListener((purchase) => {
      const request = pendingPurchase;
      if (!request || request.processing) return;
      request.processing = true;
      void handlePurchaseUpdate(IAP, request, purchase);
    });
  } catch (e) {
    console.warn("[iap] could not attach purchaseUpdatedListener:", e);
  }

  try {
    IAP.purchaseErrorListener((error) => {
      const request = pendingPurchase;
      if (!request) return;
      rejectPending(request, error, "Purchase failed");
    });
  } catch (e) {
    console.warn("[iap] could not attach purchaseErrorListener:", e);
  }
}

export async function ensureIapReady(platform: "ios" | "android"): Promise<IapStatus> {
  if (!initialized) {
    initialized = (async () => {
      try {
        const IAP = await loadIap();
        await IAP.initConnection();
        attachListeners(IAP);
        return true;
      } catch {
        // Module isn't installed (Expo Go) or native side failed to
        // boot (simulator with no signed-in store account). Surface as
        // UNAVAILABLE so the UI can render an empty state.
        return false;
      }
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
    const subs = await IAP.fetchProducts({
      skus: [...NEW_SALE_SUBSCRIPTION_SKUS],
      type: "subs",
    });

    return (subs ?? []).flatMap((s): OfferingPackage[] => {
      try {
        const sub = s as ProductSubscription;
        // expo-iap products key on `id`, not the old `productId`.
        const productId = sub.id;
        const tier = tierFromProduct(productId);
        const period = detectPeriod(productId);

        if (platform === "android") {
          // Take the first offer — the base plan. If we ever add
          // promotional offers, pick the right one here.
          const android = sub as Extract<ProductSubscription, { platform: "android" }>;
          const offer = android.subscriptionOffers?.[0];
          return [
            {
              identifier: productId,
              productId,
              priceLabel: offer?.displayPrice ?? android.displayPrice ?? "",
              period,
              tier,
              // Read side is `offerTokenAndroid`; request side wants `offerToken`.
              offerToken: offer?.offerTokenAndroid ?? undefined,
            },
          ];
        }

        return [
          {
            identifier: productId,
            productId,
            priceLabel: sub.displayPrice ?? "",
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
  if (productId === "com.braavolabs.team.monthly") return "TEAM";
  throw new Error(`Unknown product id (no tier match): ${productId}`);
}

export function legacyRestorePlanForProduct(productId: string): "INDIVIDUAL" | "TEAM" | "MANUAL_REVIEW" {
  if (productId === "com.braavolabs.individual.monthly") return "INDIVIDUAL";
  if (productId === "com.braavolabs.team.monthly") return "TEAM";
  return LEGACY_SUBSCRIPTION_SKU_MAP[productId] ?? "MANUAL_REVIEW";
}

/**
 * Purchase a package end-to-end:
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
): Promise<PurchaseResult> {
  let canonicalTier: OfferingPackage["tier"] | null = null;
  try {
    canonicalTier = tierFromProduct(pkg.productId);
  } catch {
    canonicalTier = null;
  }
  if (canonicalTier !== pkg.tier || pkg.period !== "monthly") {
    throw new Error("Purchase request does not match the canonical subscription catalog");
  }
  const status = await ensureIapReady(platform);
  if (status !== "READY") throw new Error("In-app billing is unavailable");
  if (pendingPurchase) throw new Error("A purchase is already in progress");

  return new Promise<PurchaseResult>((resolve, reject) => {
    const request: PendingPurchase = {
      authToken,
      platform,
      expectedProductId: pkg.productId,
      expectedTier: canonicalTier,
      processing: false,
      resolve,
      reject,
    };
    pendingPurchase = request;

    void (async () => {
      try {
        const IAP = await loadIap();
        // Dispatch only. expo-iap delivers success/error through the listeners
        // attached by ensureIapReady; its return payload is not an outcome.
        await IAP.requestPurchase(
          platform === "android"
            ? {
                type: "subs",
                request: {
                  google: {
                    skus: [pkg.productId],
                    subscriptionOffers: pkg.offerToken
                      ? [{ sku: pkg.productId, offerToken: pkg.offerToken }]
                      : undefined,
                  },
                },
              }
            : {
                type: "subs",
                request: { apple: { sku: pkg.productId } },
              },
        );
      } catch (error) {
        rejectPending(request, error, "Purchase dispatch failed");
      }
    })();
  });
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

function restoreOutcomeForVerification(verification: unknown): RestoreOutcome {
  if (!verification || typeof verification !== "object") return "NONE";

  const { success, planTier, status, expiresAt } = verification as {
    success?: unknown;
    planTier?: unknown;
    status?: unknown;
    expiresAt?: unknown;
  };
  if (success !== true || typeof planTier !== "string" || typeof status !== "string") {
    return "NONE";
  }

  const isCanonicalPlan = planTier === "INDIVIDUAL" || planTier === "TEAM";
  if (isCanonicalPlan) {
    if (status === "manual_review") return "MANUAL_REVIEW";
    if (status !== "active" && status !== "in_grace_period") return "NONE";
    if (typeof expiresAt !== "string") return "NONE";

    const expiresAtMs = Date.parse(expiresAt);
    return Number.isFinite(expiresAtMs) && expiresAtMs > Date.now()
      ? "ACTIVE_CANONICAL"
      : "NONE";
  }

  const isKnownLegacyPlan = [
    "FREE",
    "CREATOR",
    "PRO",
    "BUSINESS",
    "ENTERPRISE",
    "MANUAL_REVIEW",
  ].includes(planTier);
  if (status === "manual_review") return "MANUAL_REVIEW";
  if (!isKnownLegacyPlan || (status !== "active" && status !== "in_grace_period")) {
    return "NONE";
  }
  if (typeof expiresAt !== "string") return "NONE";

  const expiresAtMs = Date.parse(expiresAt);
  return Number.isFinite(expiresAtMs) && expiresAtMs > Date.now()
    ? "MANUAL_REVIEW"
    : "NONE";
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
): Promise<RestoreOutcome> {
  const status = await ensureIapReady(platform);
  if (status !== "READY") return "NONE";

  try {
    const IAP = await loadIap();
    const purchases = await IAP.getAvailablePurchases();
    if (!purchases || purchases.length === 0) return "NONE";

    const seen = new Set<string>();
    let outcome: RestoreOutcome = "NONE";
    for (const purchase of sortPurchasesForRestore(purchases)) {
      const receipt = receiptForVerify(purchase, platform);
      const productId = purchase.productId;
      if (!receipt || !productId) continue;

      const replayKey = `${productId}:${receipt}`;
      if (seen.has(replayKey)) continue;
      seen.add(replayKey);

      try {
        const verification = await api.verifyIap(authToken, {
          provider: platform === "ios" ? "apple" : "google",
          receipt,
          productId,
        });
        const receiptOutcome = restoreOutcomeForVerification(verification);
        if (receiptOutcome === "ACTIVE_CANONICAL") {
          outcome = "ACTIVE_CANONICAL";
        } else if (receiptOutcome === "MANUAL_REVIEW" && outcome === "NONE") {
          outcome = "MANUAL_REVIEW";
        }
      } catch (error) {
        console.warn("[iap] restore receipt verification failed:", error);
      }
    }
    return outcome;
  } catch {
    return "NONE";
  }
}
