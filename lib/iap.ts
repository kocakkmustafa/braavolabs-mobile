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

/**
 * Auth token captured from the last purchase/restore call so the
 * global purchase listener can verify out-of-band transactions
 * (interrupted purchases, renewals, App Store promo buys) with the
 * backend. Without a token we still finish the transaction so the
 * queue doesn't wedge; verification happens on the next restore.
 */
let lastAuthToken: string | null = null;
let lastPlatform: "ios" | "android" = "ios";
let listenersAttached = false;

type IapModule = typeof import("expo-iap");

async function loadIap(): Promise<IapModule> {
  return import("expo-iap");
}

/**
 * Global purchase listeners.
 *
 * `purchaseUpdatedListener` catches transactions that arrive outside the
 * foreground purchase flow (purchase interrupted by app kill, Ask-to-Buy
 * approvals, auto-renewals surfaced by StoreKit, App Store promoted
 * in-app purchases). It verifies with the backend via the existing
 * /billing/iap/verify endpoint, then finishes the transaction so the
 * store queue is drained.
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
      void (async () => {
        try {
          const receipt = receiptForVerify(purchase, lastPlatform);
          const productId = purchase.productId;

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
          await IAP.finishTransaction({ purchase, isConsumable: false });
        } catch (e) {
          console.warn("[iap] purchaseUpdatedListener failed:", e);
        }
      })();
    });
  } catch (e) {
    console.warn("[iap] could not attach purchaseUpdatedListener:", e);
  }

  try {
    IAP.purchaseErrorListener((error) => {
      // Not a crash path: the user cancelling is the most common case.
      // Logged so an actual store misconfiguration is visible in dev.
      console.warn("[iap] purchase error:", error?.code, error?.message);
    });
  } catch (e) {
    console.warn("[iap] could not attach purchaseErrorListener:", e);
  }
}

export async function ensureIapReady(platform: "ios" | "android"): Promise<IapStatus> {
  lastPlatform = platform;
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
      skus: SUBSCRIPTION_SKUS,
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
): Promise<{ planTier: string; expiresAt: string }> {
  lastAuthToken = authToken;
  lastPlatform = platform;
  const IAP = await loadIap();

  // Android requires the offerToken from the base plan; iOS doesn't.
  const purchase = await IAP.requestPurchase(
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

  if (!purchase) throw new Error("Purchase failed: no transaction returned");

  // requestPurchase can return a single purchase or an array
  // (Android's multi-offer support). Take the first one.
  const tx = (Array.isArray(purchase) ? purchase[0] : purchase) as Purchase;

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
    await IAP.finishTransaction({ purchase: tx, isConsumable: false });
  } catch {
    // Best-effort — backend has already granted the entitlement based
    // on the verified receipt, so a failed finish call doesn't break
    // the user's plan. We surface the warning via Sentry when wired.
  }

  return { planTier: verified.planTier, expiresAt: verified.expiresAt };
}

/**
 * Pick which purchase defines the user's plan when the store reports
 * more than one.
 *
 * This happens more often than it sounds: upgrading monthly → yearly can
 * leave both entitlements live until the old one lapses, and StoreKit
 * replays historical transactions on restore.
 *
 * ⚠️ BUSINESS RULE — currently the pre-migration behaviour (last entry
 * the store returned), kept deliberately so this migration changes
 * nothing it doesn't have to. It is a weak rule: neither store
 * contractually guarantees "newest last".
 *
 * Alternatives worth weighing:
 *   - highest tier wins   → user always gets what they paid most for
 *   - longest period wins → yearly beats monthly
 *   - newest transactionDate wins → most recent intent (both platforms
 *     expose `transactionDate: number`)
 *   - send them all, let the backend arbitrate → server already owns the
 *     tier mapping, so this keeps a single source of truth
 */
function pickPurchaseToVerify(purchases: Purchase[]): Purchase | undefined {
  return purchases[purchases.length - 1];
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
): Promise<boolean> {
  lastAuthToken = authToken;
  const status = await ensureIapReady(platform);
  if (status !== "READY") return false;

  try {
    const IAP = await loadIap();
    const purchases = await IAP.getAvailablePurchases();
    if (!purchases || purchases.length === 0) return false;

    const latest = pickPurchaseToVerify(purchases);
    if (!latest) return false;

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
