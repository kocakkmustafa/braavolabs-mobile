/**
 * API host trust for the mobile companion (BR-P0-004).
 *
 * `EXPO_PUBLIC_API_URL` is baked in at build time (eas.json), so a wrong or
 * hostile value ships inside the binary and every request — including the
 * bearer token and the IAP receipt — goes to it. The previous guard in api.ts
 * checked only that the URL started with `https://`, and only when
 * EXPO_PUBLIC_ENV was exactly "production". Two gaps followed:
 *
 *   1. the `preview` profile distributes real builds to real testers with
 *      EXPO_PUBLIC_ENV="preview", so it was never checked at all;
 *   2. no HOST check — `https://attacker.test/api/v1` passed cleanly.
 *
 * Policy mirrors the CLI (forge/config.ts): official hosts allowlisted by exact
 * equality, loopback and private-LAN allowed only for development builds, and
 * HTTPS required everywhere else.
 */

/** Compared by exact equality — never suffix, which `braavolabs.com.evil.test` satisfies. */
export const OFFICIAL_API_HOSTS = [
  "api.braavolabs.com",
  "braavolabs.com",
  "www.braavolabs.com",
] as const;

export class UntrustedApiHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UntrustedApiHostError";
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** RFC1918 + link-local — a dev machine on the same Wi-Fi as the phone. */
function isPrivateLan(host: string): boolean {
  return (
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

export interface BuildContext {
  /** EXPO_PUBLIC_ENV — "development" | "preview" | "production" | undefined. */
  env?: string;
  /** EXPO_PUBLIC_MOCK === "1" — no network at all. */
  mock?: boolean;
  /** Metro's __DEV__. */
  dev?: boolean;
}

/** A build that may legitimately point at a laptop on the LAN over http. */
export function isDevelopmentBuild(ctx: BuildContext): boolean {
  return ctx.mock === true || ctx.dev === true || ctx.env === "development";
}

/**
 * Throw unless `apiBase` is safe to send credentials to for this build.
 *
 * Development builds may use loopback or a private-LAN address over http.
 * Every other build — preview included, because preview goes to real testers —
 * must use HTTPS against an official host.
 */
export function assertApiBaseTrusted(apiBase: string, ctx: BuildContext): void {
  let url: URL;
  try {
    url = new URL(apiBase);
  } catch {
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL is not a valid URL: ${apiBase}`,
    );
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL must be http(s). Got: ${url.protocol}`,
    );
  }

  const host = url.hostname.toLowerCase();
  const https = url.protocol === "https:";
  const dev = isDevelopmentBuild(ctx);

  if (dev && (LOOPBACK.has(host) || isPrivateLan(host))) return;

  if (!https) {
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL must be https:// in a ${ctx.env ?? "non-development"} ` +
        `build — a bearer token would cross the network in the clear. Got: ${url.origin}`,
    );
  }
  if (!(OFFICIAL_API_HOSTS as readonly string[]).includes(host)) {
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL points at an unrecognised host: ${url.origin}. ` +
        `Expected one of: ${OFFICIAL_API_HOSTS.map((h) => `https://${h}`).join(", ")}.`,
    );
  }
}
