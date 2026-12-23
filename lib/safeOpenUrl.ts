/**
 * Centralised external URL opener with a hostname allowlist.
 *
 * Every `WebBrowser.openBrowserAsync` in the app routes through here.
 * Two reasons:
 *
 *   1. Defence in depth — today every caller hardcodes the URL, but
 *      one accidental `openBrowserAsync(userControlledString)` in a
 *      future refactor would happily open phishing pages. The
 *      allowlist makes that class of bug a no-op + surfaces it via
 *      observability instead of through user reports.
 *
 *   2. Single audit point — when we add a new domain (say a
 *      community forum or status page) we update one constant and
 *      every callsite picks it up.
 *
 * The allowlist accepts only exact HTTPS origins with no embedded
 * credentials. No wildcard subdomains, custom ports, or protocol
 * relaxation. If a needed origin is
 * missing the call silently fails (logged to Sentry) — never falls
 * through to opening the URL anyway.
 */

import * as WebBrowser from "expo-web-browser";
import { captureException } from "./observability";

/**
 * Exact origins we'll open in the in-app browser. Keep alphabetical
 * and commented so it's obvious why each is here.
 */
const ALLOWED_ORIGINS: ReadonlySet<string> = new Set([
  "https://app.braavolabs.com",  // Authenticated dashboard + billing recovery
  "https://apps.apple.com",      // Apple subscription management deep-link
  "https://braavolabs.com",      // Legacy public links during canonical redirects
  "https://play.google.com",     // Google subscription management deep-link
  "https://support.apple.com",   // Official Sign in with Apple access-removal help
  "https://t.me",                // Opens the Telegram bot with a one-use link code
  "https://www.braavolabs.com",  // Public terms + privacy
]);

// URL parser and browser errors can echo the entire input, including
// credentials and query parameters. Report only the failing stage.
function reportLinkFailure(stage: "parse" | "protocol" | "credentials" | "origin" | "open") {
  captureException(new Error("External link failed: " + stage), { source: "openExternalUrl." + stage });
  return false;
}

export async function openExternalUrl(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return reportLinkFailure("parse");
  }
  if (parsed.protocol !== "https:") return reportLinkFailure("protocol");
  if (parsed.username || parsed.password) return reportLinkFailure("credentials");
  if (!ALLOWED_ORIGINS.has(parsed.origin)) return reportLinkFailure("origin");

  try {
    // iOS cancellation and dismissal mean the browser did open.
    const result = await WebBrowser.openBrowserAsync(url);
    return result?.type !== "locked";
  } catch {
    return reportLinkFailure("open");
  }
}
