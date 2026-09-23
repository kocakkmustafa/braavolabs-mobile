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
  "https://www.braavolabs.com",  // Public terms + privacy
]);

export async function openExternalUrl(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (err) {
    // Malformed URL — refuse and report. Never opens.
    captureException(err, { source: "openExternalUrl.parse", url });
    return;
  }

  if (parsed.protocol !== "https:") {
    captureException(new Error("Blocked non-HTTPS external URL"), {
      source: "openExternalUrl.protocol",
      url,
      protocol: parsed.protocol,
    });
    return;
  }

  if (parsed.username || parsed.password) {
    captureException(new Error("Blocked credential-bearing external URL"), {
      source: "openExternalUrl.credentials",
      url,
    });
    return;
  }

  if (!ALLOWED_ORIGINS.has(parsed.origin)) {
    captureException(new Error("Blocked non-allowlisted external URL origin"), {
      source: "openExternalUrl.origin",
      url,
      origin: parsed.origin,
    });
    return;
  }

  try {
    await WebBrowser.openBrowserAsync(url);
  } catch (err) {
    captureException(err, { source: "openExternalUrl.open", url });
  }
}
