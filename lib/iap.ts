/**
 * In-App Purchase wrapper.
 *
 * Uses RevenueCat (`react-native-purchases`) as the unifying SDK across
 * iOS (StoreKit) and Android (Play Billing). RevenueCat keeps an
 * entitlement cache + handles renewals / restores so we don't have to
 * speak two store APIs in the app.
 *
 * The backend (`POST /api/v1/billing/iap/verify`) is the source of
 * truth — RevenueCat tells us "looks like the user paid", we verify
 * with Apple/Google, and ONLY then upgrade the user's plan. This
 * defends against jailbroken devices that fake StoreKit responses.
 *
 * RevenueCat is loaded lazily so app boot doesn't block on its native
 * modules. When the API key is missing (development without an EAS
 * build, or operators who haven't onboarded yet) the module surfaces
 * `UNAVAILABLE` and the Plans screen shows a "configure billing"
 * empty state.
 */

import Constants from "expo-constants";
import { api } from "./api";

const REVENUECAT_KEY_IOS =
  process.env.EXPO_PUBLIC_REVENUECAT_KEY_IOS ??
  (Constants.expoConfig?.extra as Record<string, string> | undefined)?.revenuecatIosKey;
const REVENUECAT_KEY_ANDROID =
  process.env.EXPO_PUBLIC_REVENUECAT_KEY_ANDROID ??
  (Constants.expoConfig?.extra as Record<string, string> | undefined)?.revenuecatAndroidKey;

export type IapStatus = "READY" | "UNAVAILABLE" | "INITIALIZING";

export interface OfferingPackage {
  identifier: string;
  productId: string;
  priceLabel: string;
  period: "monthly" | "yearly";
  tier: "CREATOR" | "BUSINESS" | "PRO" | "ENTERPRISE";
}

let initialized: Promise<boolean> | null = null;

export async function ensureIapReady(platform: "ios" | "android"): Promise<IapStatus> {
  const apiKey = platform === "ios" ? REVENUECAT_KEY_IOS : REVENUECAT_KEY_ANDROID;
  if (!apiKey) return "UNAVAILABLE";

  if (!initialized) {
    initialized = (async () => {
      try {
        const Purchases = (await import("react-native-purchases")).default;
        await Purchases.configure({ apiKey });
        return true;
      } catch {
        return false;
      }
    })();
  }
  const ok = await initialized;
  return ok ? "READY" : "UNAVAILABLE";
}

/**
 * Fetch the configured offerings from RevenueCat. The dashboard
 * configures one offering per tier × cadence (monthly/yearly); we map
 * the productId back to our internal tier via PRODUCT_TIER_MAP — the
 * backend does the same so they stay in sync.
 */
export async function listOfferings(platform: "ios" | "android"): Promise<OfferingPackage[]> {
  const status = await ensureIapReady(platform);
  if (status !== "READY") return [];

  try {
    const Purchases = (await import("react-native-purchases")).default;
    const offerings = await Purchases.getOfferings();
    const current = offerings.current;
    if (!current) return [];
    // Drop unmappable packages instead of breaking the whole list — a
    // future RevenueCat dashboard typo shouldn't blank the Plans screen,
    // and the surviving tiers still let the user subscribe.
    return current.availablePackages.flatMap((pkg: any): OfferingPackage[] => {
      try {
        return [{
          identifier: pkg.identifier,
          productId: pkg.product.identifier,
          priceLabel: pkg.product.priceString,
          period: pkg.packageType === "ANNUAL" ? "yearly" : "monthly",
          tier: tierFromProduct(pkg.product.identifier),
        }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

function tierFromProduct(productId: string): OfferingPackage["tier"] {
  // Earlier this defaulted to ENTERPRISE on any unknown product id, which
  // silently mapped fat-fingered SKUs (or anything new the App Store /
  // Play Console ships before the app catches up) to the *most expensive*
  // plan — confusing the UI and putting the wrong tier in the verify body.
  // Refuse instead so callers can surface a real error and we don't lie
  // about the tier.
  const lower = productId.toLowerCase();
  if (lower.includes("creator")) return "CREATOR";
  if (lower.includes("business")) return "BUSINESS";
  // Check ENTERPRISE before PRO so "enterprise" doesn't accidentally
  // resolve to PRO via the substring match.
  if (lower.includes("enterprise")) return "ENTERPRISE";
  if (lower.includes("pro")) return "PRO";
  throw new Error(`Unknown product id (no tier match): ${productId}`);
}

/**
 * Purchase a package end-to-end:
 *   1. RevenueCat triggers the native StoreKit / Play Billing sheet.
 *   2. On success, RevenueCat returns CustomerInfo (for the SDK side)
 *      and the receipt blob.
 *   3. We forward the receipt to /api/v1/billing/iap/verify so the
 *      backend confirms with Apple/Google before flipping the plan.
 *
 * Returns the verified plan tier on success.
 */
export async function purchasePackage(
  authToken: string,
  platform: "ios" | "android",
  pkg: OfferingPackage,
): Promise<{ planTier: string; expiresAt: string }> {
  const Purchases = (await import("react-native-purchases")).default;
  const offerings = await Purchases.getOfferings();
  const sdkPackage = offerings.current?.availablePackages.find((p: any) => p.identifier === pkg.identifier);
  if (!sdkPackage) throw new Error("Offering package not found in RevenueCat");

  const result = await Purchases.purchasePackage(sdkPackage);
  // RevenueCat's CustomerInfo carries the entitlement state but is NOT
  // a store receipt — `originalAppUserId` is the RC-side identifier the
  // user is logged in under. Forwarding it as the receipt would mean
  // the backend can never verify with Apple/Google. If the SDK didn't
  // expose a real receipt (`transactionReceipt` on iOS / `purchaseToken`
  // on Android) we'd rather fail loudly here than silently send a
  // garbage value to the verify endpoint.
  const transaction = (result as { transaction?: { transactionReceipt?: string; purchaseToken?: string } }).transaction;
  const receipt = platform === "ios"
    ? transaction?.transactionReceipt
    : transaction?.purchaseToken;
  if (!receipt) {
    throw new Error(
      `RevenueCat ${platform} purchase succeeded but returned no receipt — cannot verify with the store. Please retry or restore purchases.`,
    );
  }

  const verified = await api.verifyIap(authToken, {
    provider: platform === "ios" ? "apple" : "google",
    receipt,
    productId: pkg.productId,
  });
  return { planTier: verified.planTier, expiresAt: verified.expiresAt };
}

/**
 * Restore Purchases — required by Apple Guideline 3.1.1. Without it
 * App Review rejects the build. Restores the device's existing
 * entitlements (re-issues receipts for already-purchased subscriptions)
 * then re-verifies with our backend so the plan reflects on web too.
 */
export async function restorePurchases(authToken: string, platform: "ios" | "android"): Promise<boolean> {
  const status = await ensureIapReady(platform);
  if (status !== "READY") return false;

  try {
    const Purchases = (await import("react-native-purchases")).default;
    const customerInfo = await Purchases.restorePurchases();
    const activeEntitlements = Object.values(customerInfo.entitlements?.active ?? {});
    if (activeEntitlements.length === 0) return false;

    // Re-verify the latest receipt against our backend so the web side
    // sees the entitlement instantly. `latestPurchaseDate` plus the
    // entitlement's `productIdentifier` are what RevenueCat surfaces;
    // the actual store receipt has to come from the latest non-active
    // transaction blob. RevenueCat's `customerInfo.originalAppUserId`
    // is NOT a receipt — passing it here was a long-standing bug that
    // sent a user id to a server that expected store-signed bytes.
    const entitlement = activeEntitlements[0] as {
      productIdentifier?: string;
      latestPurchaseDate?: string;
    };
    const productId = entitlement?.productIdentifier;
    if (!productId) return false;

    // RevenueCat does not expose the raw Apple/Google receipt blob
    // from `restorePurchases`; the SDK only re-syncs entitlement state.
    // For server-side re-verification we ask RevenueCat for the cached
    // customer info as JSON (which IS a payload the backend can hand
    // to RevenueCat's REST API when REVENUECAT_WEBHOOK_SECRET is set),
    // falling back to the entitlement's product id alone when the
    // backend isn't on the RevenueCat path. Either way we never
    // forward `originalAppUserId` as a receipt again.
    const receiptPayload = JSON.stringify({
      provider: "revenuecat",
      originalAppUserId: (customerInfo as { originalAppUserId?: string }).originalAppUserId ?? null,
      latestPurchaseDate: entitlement.latestPurchaseDate ?? null,
      productIdentifier: productId,
    });

    await api.verifyIap(authToken, {
      // The server's "revenuecat" branch is the one path that accepts a
      // CustomerInfo JSON blob; native flows still need a real receipt
      // surfaced via purchasePackage above.
      provider: "revenuecat",
      receipt: receiptPayload,
      productId,
    });
    return true;
  } catch {
    return false;
  }
}
