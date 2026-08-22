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
] as const;

export class UntrustedApiHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UntrustedApiHostError";
  }
}

export interface CustomHostApproval {
  /** Canonical scheme + hostname + effective port (default 443 included). */
  origin: string;
  /** Exact TLS certificate/public-key identity approved by the user. */
  fingerprint: string;
}

export interface CustomHostEvidence {
  approval?: CustomHostApproval;
  /** Fingerprint observed for this connection before credentials are sent. */
  presentedFingerprint?: string;
}

const SHA256_FINGERPRINT = /^sha256:[0-9a-f]{64}$/;
const FORBIDDEN_CREDENTIAL_HOSTS = new Set([
  "braavolabs.com",
  "www.braavolabs.com",
]);

function assertCredentialHostAllowed(host: string): void {
  const normalizedHost = host.toLowerCase();
  const terminalDots = normalizedHost.match(/\.+$/)?.[0].length ?? 0;
  if (terminalDots >= 2) {
    throw new UntrustedApiHostError(
      "Custom API host contains a malformed multi-dot hostname.",
    );
  }

  const canonicalHost = terminalDots === 1
    ? normalizedHost.slice(0, -1)
    : normalizedHost;
  if (FORBIDDEN_CREDENTIAL_HOSTS.has(canonicalHost)) {
    throw new UntrustedApiHostError(
      "Public Braavolabs marketing hosts cannot be approved as credential-bearing API origins.",
    );
  }
}

function normalizeFingerprint(fingerprint: string): string {
  const normalized = fingerprint.trim().toLowerCase();
  if (!SHA256_FINGERPRINT.test(normalized)) {
    throw new UntrustedApiHostError(
      "Custom API host requires an exact sha256:<64 lowercase hex> TLS fingerprint.",
    );
  }
  return normalized;
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === "https:" ? "443" : "80";
}

/**
 * Canonical credential boundary. URL.origin intentionally omits a default
 * port; trust records must include it so every approved endpoint has the same
 * scheme + host + port representation.
 */
function credentialOrigin(url: URL): string {
  return `${url.protocol}//${url.hostname.toLowerCase()}:${effectivePort(url)}`;
}

export function createCustomHostApproval(
  apiBase: string,
  fingerprint: string,
): CustomHostApproval {
  let url: URL;
  try {
    url = new URL(apiBase);
  } catch {
    throw new UntrustedApiHostError("Cannot approve an invalid custom API URL.");
  }
  if (url.protocol !== "https:") {
    throw new UntrustedApiHostError("Custom API host approval requires https://.");
  }
  if (url.username || url.password) {
    throw new UntrustedApiHostError("Custom API URL must not contain embedded credentials.");
  }
  assertCredentialHostAllowed(url.hostname);
  return {
    origin: credentialOrigin(url),
    fingerprint: normalizeFingerprint(fingerprint),
  };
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
export function assertApiBaseTrusted(
  apiBase: string,
  ctx: BuildContext,
  customHost: CustomHostEvidence = {},
): void {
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

  if (url.username || url.password) {
    throw new UntrustedApiHostError(
      "EXPO_PUBLIC_API_URL must not contain embedded credentials.",
    );
  }
  assertCredentialHostAllowed(host);

  if (dev && (LOOPBACK.has(host) || isPrivateLan(host))) return;

  if (!https) {
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL must be https:// in a ${ctx.env ?? "non-development"} ` +
        `build — a bearer token would cross the network in the clear. Got: ${url.origin}`,
    );
  }
  if ((OFFICIAL_API_HOSTS as readonly string[]).includes(host)) {
    if (effectivePort(url) === "443") return;
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL uses an unapproved official-host port: ${url.origin}.`,
    );
  }

  const origin = credentialOrigin(url);
  const approval = customHost.approval;
  if (!approval || !customHost.presentedFingerprint) {
    throw new UntrustedApiHostError(
      `EXPO_PUBLIC_API_URL points at an unrecognised origin: ${url.origin}. ` +
        "Explicit origin and TLS fingerprint approval is required before credentials are sent.",
    );
  }

  const presentedFingerprint = normalizeFingerprint(customHost.presentedFingerprint);
  if (approval.origin !== origin || approval.fingerprint !== presentedFingerprint) {
    throw new UntrustedApiHostError(
      `Custom API trust evidence does not match the presented origin: ${url.origin}.`,
    );
  }
}
