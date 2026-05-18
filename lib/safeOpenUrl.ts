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
 * The allowlist accepts only HTTPS + exact hostname matches. No
 * wildcard subdomains, no protocol relaxation. If a needed domain is
 * missing the call silently fails (logged to Sentry) — never falls
 * through to opening the URL anyway.
 */

import * as WebBrowser from "expo-web-browser";
import { captureException } from "./observability";

/**
 * Exact hostnames we'll open in the in-app browser. Keep alphabetical
 * and commented so it's obvious why each is here.
 */
const ALLOWED_HOSTNAMES: ReadonlySet<string> = new Set([
  "apps.apple.com",       // Apple subscription management deep-link
  "braavolabs.com",       // Our marketing + terms + privacy + dashboard
  "play.google.com",      // Google subscription management deep-link
  "www.braavolabs.com",   // Defensive — in case rewrites add a www prefix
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

  if (!ALLOWED_HOSTNAMES.has(parsed.hostname)) {
    captureException(new Error("Blocked non-allowlisted external URL"), {
      source: "openExternalUrl.hostname",
      url,
      hostname: parsed.hostname,
    });
    return;
  }

  try {
    await WebBrowser.openBrowserAsync(url);
  } catch (err) {
    captureException(err, { source: "openExternalUrl.open", url });
  }
}
