/**
 * Build-time switch for in-app purchase on Android.
 *
 * Android subscriptions are not on sale: the Play product and the server-side
 * Google receipt verification are not ready. While this is `false`,
 * `ensureIapReady("android")` reports UNAVAILABLE without opening a Play Billing
 * connection or querying products, so `listOfferings`, `purchasePackage` and
 * `restorePurchases` all take their existing "unavailable" paths. iOS ignores
 * this switch.
 *
 * Do NOT flip this in an ordinary change. Opening Android sales needs the Play
 * product, the verified server path and an Orchestration decision (selling is a
 * founder decision).
 */
export const ANDROID_IAP_ENABLED = false;

// BRA-298: enable only after the ownership endpoint and device checks are approved.
export const SILENT_RESTORE_ENABLED = false;
