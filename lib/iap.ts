/**
 * In-App Purchase wrapper — direct StoreKit (iOS) + Play Billing
 * (Android) via `react-native-iap`. No middleware.
 *
 * Flow:
 *   1. `requestSubscription` triggers the native purchase sheet.
 *   2. On success we get back the raw store receipt
 *      (transactionReceipt on iOS, purchaseToken on Android).
 *   3. We POST it to /api/v1/billing/iap/verify so the backend
 *      verifies with Apple's verifyReceipt / Google's Play Developer
 *      API before flipping the user's plan. The backend is the source
 *      of truth — a jailbroken device can fake a StoreKit response,
 *      but it can't forge a signed Apple/Google verification.
 *   4. `finishTransaction` acknowledges the purchase. Google
 *      auto-refunds within 3 days if the buyer is never acknowledged;
 *      iOS handles auto-renewable subs automatically but calling
 *      finishTransaction is the documented best-practice.
 *
 * The native module is loaded lazily so app boot doesn't block on
 * StoreKit / Play Billing initialisation. In Expo Go (no native
 * code) the import fails silently and the status flips to
 * UNAVAILABLE — the Plans screen renders an empty state in that case.
 */

import { api } from "./api";

/**
 * Subscription SKUs that match the product identifiers configured in
 * App Store Connect (iOS) and Play Console (Android). Both stores
 * MUST use the same identifier set, and the server's tier mapping in
 * /billing/iap/verify must agree.
 *
 * Naming convention: `com.braavolabs.<tier>.<cadence>`
 *   - tier:    creator | business | pro | enterprise
 *   - cadence: monthly | yearly
 *
 * Edit this list when you add a new tier or cadence — the Plans
 * screen filters automatically. The product ID → tier mapping lives
 * in `tierFromProduct` below; keep it aligned with the server.
 */
const SUBSCRIPTION_SKUS = [
  "com.braavolabs.creator.monthly",
  "com.braavolabs.creator.yearly",
  "com.braavolabs.business.monthly",
  "com.braavolabs.business.yearly",
  "com.braavolabs.pro.monthly",
  "com.braavolabs.pro.yearly",
];

export type IapStatus = "READY" | "UNAVAILABLE" | "INITIALIZING";

export interface OfferingPackage {
  identifier: string;
  productId: string;
  priceLabel: string;
  period: "monthly" | "yearly";
  tier: "CREATOR" | "BUSINESS" | "PRO" | "ENTERPRISE";
  /**
   * Android only — the Play Billing base-plan offer token, required
   * when calling requestSubscription. iOS doesn't use this.
   */
  offerToken?: string;
}

/**
 * Shape of the fields we read off a react-native-iap purchase.
 */
type StoreTx = {
  transactionId?: string;
  originalTransactionIdentifierIOS?: string;
  transactionReceipt?: string;
  purchaseToken?: string;
  productId?: string;
};

/**
 * The value the backend's /billing/iap/verify expects in `receipt`.
 *
 * iOS: the StoreKit **transactionId** — NOT the base64 `transactionReceipt`
 * blob. The backend is configured with the App Store Server API
 * (APPLE_ISSUER_ID set, and no APPLE_SHARED_SECRET, so the legacy
 * /verifyReceipt path is unavailable). It looks the purchase up via
 * `GET /inApps/v1/subscriptions/{transactionId}`. Sending the receipt blob
 * made the Server API treat it as a transaction id and 404, which App
 * Review saw as an error after tapping Subscribe (Guideline 2.1(b)).
 * Fall back to the original transaction id; never send the blob — the
 * backend can't verify it.
 * Android: the Play purchaseToken (unchanged).
 */
function receiptForVerify(tx: StoreTx, platform: "ios" | "android"): string | undefined {
  if (platform === "android") return tx.purchaseToken;
  return tx.transactionId ?? tx.originalTransactionIdentifierIOS;
}

let initialized: Promise<boolean> | null = null;

/**
 * Auth token captured from the last purchase/restore call so the
 * global purchase listener can verify out-of-band transactions
 * (interrupted purchases, renewals, App Store promo buys) with the
 * backend. Without a token we still finish the transaction so the
 * queue doesn't wedge; verification happens on the next restore.
 */
let lastAuthToken: string | null = null;
let lastPlatform: "ios" | "android" = "ios";
let purchaseListenerAttached = false;

/**
 * Global purchase-updated listener — catches transactions that arrive
 * outside the foreground purchase flow (purchase interrupted by app
 * kill, Ask-to-Buy approvals, auto-renewals surfaced by StoreKit,
 * App Store promoted in-app purchases). Verifies the receipt with the
 * backend via the existing /billing/iap/verify endpoint, then finishes
 * the transaction so the store queue is drained. All failures are
 * logged quietly — never throws, never blocks app boot.
 */
function attachPurchaseListener(RNIap: typeof import("react-native-iap")) {
  if (purchaseListenerAttached) return;
  purchaseListenerAttached = true;
  try {
    RNIap.purchaseUpdatedListener((purchase) => {
      void (async () => {
        try {
          const tx = purchase as StoreTx;
          const receipt = receiptForVerify(tx, lastPlatform);
          const productId = tx.productId;

          if (receipt && productId && lastAuthToken) {
            try {
              await api.verifyIap(lastAuthToken, {
                provider: lastPlatform === "ios" ? "apple" : "google",
                receipt,
                productId,
              });
            } catch (e) {
              console.warn("[iap] background receipt verification failed:", e);
            }
          }

          // Always finish — Google auto-refunds unacknowledged purchases
          // after 3 days, and an unfinished iOS transaction re-fires the
          // listener on every launch.
          await RNIap.finishTransaction({
            purchase: purchase as Parameters<
              typeof RNIap.finishTransaction
            >[0]["purchase"],
            isConsumable: false,
          });
        } catch (e) {
          console.warn("[iap] purchaseUpdatedListener failed:", e);
        }
      })();
    });
  } catch (e) {
    console.warn("[iap] could not attach purchaseUpdatedListener:", e);
  }
}

export async function ensureIapReady(platform: "ios" | "android"): Promise<IapStatus> {
  lastPlatform = platform;
  if (!initialized) {
    initialized = (async () => {
      try {
        const RNIap = await import("react-native-iap");
        await RNIap.initConnection();
        attachPurchaseListener(RNIap);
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
    const RNIap = await import("react-native-iap");
    const subs = await RNIap.getSubscriptions({ skus: SUBSCRIPTION_SKUS });

    return subs.flatMap((s: unknown): OfferingPackage[] => {
      try {
        const sub = s as {
          productId: string;
          localizedPrice?: string;
          price?: string;
          subscriptionOfferDetails?: Array<{
            offerToken?: string;
            pricingPhases?: {
              pricingPhaseList?: Array<{ formattedPrice?: string }>;
            };
          }>;
        };
        const productId = sub.productId;
        const tier = tierFromProduct(productId);
        const period = detectPeriod(productId);

        if (platform === "android") {
          // Google's billing-client surfaces price via
          // subscriptionOfferDetails[0].pricingPhases[0].formattedPrice.
          // Take the first offer — the base plan. If we ever add
          // promotional offers, pick the right one here.
          const offer = sub.subscriptionOfferDetails?.[0];
          const priceLabel =
            offer?.pricingPhases?.pricingPhaseList?.[0]?.formattedPrice ?? "";
          return [
            {
              identifier: productId,
              productId,
              priceLabel,
              period,
              tier,
              offerToken: offer?.offerToken,
            },
          ];
        } else {
          return [
            {
              identifier: productId,
              productId,
              priceLabel: sub.localizedPrice ?? sub.price ?? "",
              period,
              tier,
            },
          ];
        }
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

function detectPeriod(productId: string): "monthly" | "yearly" {
  return productId.toLowerCase().includes("yearly") ? "yearly" : "monthly";
}

function tierFromProduct(productId: string): OfferingPackage["tier"] {
  // Order matters: check ENTERPRISE before PRO so "enterprise" doesn't
  // accidentally resolve to PRO via the substring match.
  const lower = productId.toLowerCase();
  if (lower.includes("creator")) return "CREATOR";
  if (lower.includes("business")) return "BUSINESS";
  if (lower.includes("enterprise")) return "ENTERPRISE";
  if (lower.includes("pro")) return "PRO";
  throw new Error(`Unknown product id (no tier match): ${productId}`);
}

/**
 * Purchase a package end-to-end:
 *   1. requestSubscription opens the native StoreKit / Play Billing sheet.
 *   2. The native side returns a SubscriptionPurchase with the raw receipt.
 *   3. POST receipt → backend → Apple/Google verifyReceipt → entitlement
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
): Promise<{ planTier: string; expiresAt: string }> {
  lastAuthToken = authToken;
  lastPlatform = platform;
  const RNIap = await import("react-native-iap");

  // Android requires the offerToken from the base plan; iOS doesn't.
  const purchase =
    platform === "android"
      ? await RNIap.requestSubscription({
          sku: pkg.productId,
          subscriptionOffers: pkg.offerToken
            ? [{ sku: pkg.productId, offerToken: pkg.offerToken }]
            : undefined,
        } as Parameters<typeof RNIap.requestSubscription>[0])
      : await RNIap.requestSubscription({ sku: pkg.productId } as Parameters<
          typeof RNIap.requestSubscription
        >[0]);

  if (!purchase) throw new Error("Purchase failed: no receipt returned");

  // requestSubscription can return a single purchase or an array
  // (Android's multi-offer support). Take the first one.
  const tx = (Array.isArray(purchase) ? purchase[0] : purchase) as StoreTx;

  const receipt = receiptForVerify(tx, platform);

  if (!receipt) {
    throw new Error(
      `${platform} purchase succeeded but the store didn't return a transaction id. Please retry or restore purchases.`,
    );
  }

  const verified = await api.verifyIap(authToken, {
    provider: platform === "ios" ? "apple" : "google",
    receipt,
    productId: pkg.productId,
  });

  // Acknowledge the transaction. Google refunds the buyer after 3 days
  // if this isn't called; iOS handles auto-renewable subs automatically
  // but Apple's docs still recommend the explicit finish call.
  try {
    await RNIap.finishTransaction({
      purchase: tx as Parameters<typeof RNIap.finishTransaction>[0]["purchase"],
      isConsumable: false,
    });
  } catch {
    // Best-effort — backend has already granted the entitlement based
    // on the verified receipt, so a failed finish call doesn't break
    // the user's plan. We surface the warning via Sentry when wired.
  }

  return { planTier: verified.planTier, expiresAt: verified.expiresAt };
}

/**
 * Restore Purchases — required by Apple Guideline 3.1.1. Without it
 * App Review rejects the build. Reads the device's existing
 * entitlements (the store issues fresh receipts for already-bought
 * subscriptions) then re-verifies with our backend so the plan
 * reflects on web too.
 */
export async function restorePurchases(
  authToken: string,
  platform: "ios" | "android",
): Promise<boolean> {
  lastAuthToken = authToken;
  const status = await ensureIapReady(platform);
  if (status !== "READY") return false;

  try {
    const RNIap = await import("react-native-iap");
    const purchases = await RNIap.getAvailablePurchases();
    if (purchases.length === 0) return false;

    // Verify the most recent active purchase. If a user has multiple
    // active subscriptions (e.g. an old monthly + a new yearly), we
    // verify the latest one — the server treats higher tier / longer
    // period as the canonical plan.
    const latest = purchases[purchases.length - 1] as StoreTx;
    const receipt = receiptForVerify(latest, platform);
    const productId = latest.productId;

    if (!receipt || !productId) return false;

    await api.verifyIap(authToken, {
      provider: platform === "ios" ? "apple" : "google",
      receipt,
      productId,
    });
    return true;
  } catch {
    return false;
  }
}
