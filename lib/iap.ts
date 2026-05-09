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
    return current.availablePackages.map((pkg: any) => ({
      identifier: pkg.identifier,
      productId: pkg.product.identifier,
      priceLabel: pkg.product.priceString,
      period: pkg.packageType === "ANNUAL" ? "yearly" : "monthly",
      tier: tierFromProduct(pkg.product.identifier),
    }));
  } catch {
    return [];
  }
}

function tierFromProduct(productId: string): OfferingPackage["tier"] {
  if (productId.includes("creator")) return "CREATOR";
  if (productId.includes("business")) return "BUSINESS";
  if (productId.includes("pro")) return "PRO";
  return "ENTERPRISE";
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
  const receipt =
    platform === "ios"
      ? (result as any).transaction?.transactionReceipt ??
        (result as any).customerInfo?.originalAppUserId ?? ""
      : (result as any).transaction?.purchaseToken ??
        (result as any).customerInfo?.originalAppUserId ?? "";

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
    // sees the entitlement instantly.
    const productId = (activeEntitlements[0] as any)?.productIdentifier;
    if (!productId) return false;

    await api.verifyIap(authToken, {
      provider: platform === "ios" ? "apple" : "google",
      receipt: (customerInfo as any).originalAppUserId ?? "",
      productId,
    });
    return true;
  } catch {
    return false;
  }
}
