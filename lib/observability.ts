/**
 * Crash + error reporting wrapper. We DON'T import @sentry/react-native
 * eagerly — it adds ~200KB and only matters if a DSN is configured.
 * Instead, we noop until the DSN env var is set, then dynamically
 * import the SDK on first use.
 *
 * Wire by:
 *   1. `pnpm add @sentry/react-native`
 *   2. Set EXPO_PUBLIC_SENTRY_DSN in eas.json build profiles
 *   3. Run `eas build` — the wrapper picks it up automatically
 *
 * Used as:
 *   import { initObservability, captureException } from "@/lib/observability";
 *   initObservability();        // call once in app/_layout.tsx
 *   captureException(err);      // anywhere
 *
 * Typed as `any` deliberately — adding @sentry/react-native to deps
 * just for types would defeat the lazy-load goal. The runtime calls
 * are simple enough that strict typing buys little here.
 */
type SentryShim = {
  init: (opts: Record<string, unknown>) => void;
  captureException: (e: unknown, ctx?: Record<string, unknown>) => void;
  captureMessage: (m: string, level?: string) => void;
  setUser: (u: { id?: string; email?: string } | null) => void;
};

let sentry: SentryShim | null = null;
let sentryReady = false;

/**
 * Keys whose values we strip from any breadcrumb / event body before it
 * leaves the device. `password` / `token` already covered the obvious
 * cases, but the API also carries `refreshToken`, `Authorization` bearer
 * headers, `apiKey`, IAP `receipt` blobs, user `email`, and `name` —
 * all of which would otherwise ride into Sentry. Crash data is declared
 * Unlinked in `PrivacyInfo.xcprivacy`; sending PII would silently break
 * that declaration.
 */
const SENSITIVE_KEY_RE =
  /("(?:password|passwordHash|token|refreshToken|access_token|accessToken|authorization|bearer|apiKey|api_key|receipt|transactionReceipt|purchaseToken|secret|webhookSecret|email|phone)"\s*:\s*)"[^"]*"/gi;

function redactString(value: string): string {
  return value.replace(SENSITIVE_KEY_RE, '$1"[redacted]"');
}

function deepRedact(value: unknown, depth = 0): unknown {
  if (depth > 5) return value; // bail before pathological recursion
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((v) => deepRedact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (/^(authorization|cookie|set-cookie|x-api-key|x-auth-token)$/i.test(k)) {
        out[k] = "[redacted]";
      } else {
        out[k] = deepRedact(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export async function initObservability(): Promise<void> {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn || sentryReady) return;
  try {
    /* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any */
    // The type-cast lets us require Sentry without committing it as a
    // dep. If the package isn't installed, the require throws and we
    // fall through to the catch — i.e. the app degrades gracefully.
    const mod: any = require("@sentry/react-native");
    /* eslint-enable */

    sentry = mod as SentryShim;
    sentry.init({
      dsn,
      environment: process.env.EXPO_PUBLIC_ENV ?? "development",
      tracesSampleRate: 0.1,
      enableNative: true,
      enableAutoSessionTracking: true,
      // Strip secrets + PII from breadcrumb bodies. The redaction list
      // matches the web's pino redaction list so the two sides agree on
      // what's safe to log.
      beforeBreadcrumb: (crumb: { data?: Record<string, unknown> }) => {
        if (crumb?.data) {
          crumb.data = deepRedact(crumb.data) as Record<string, unknown>;
        }
        return crumb;
      },
      // beforeSend gets the whole event right before transmit — last
      // line of defence for anything beforeBreadcrumb missed (e.g.
      // captured exception messages that interpolate a token).
      beforeSend: (event: Record<string, unknown>) => {
        return deepRedact(event) as Record<string, unknown>;
      },
    });
    sentryReady = true;
  } catch {
    // Sentry SDK not installed or failed to init — silently degrade.
  }
}

export function captureException(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  sentry?.captureException(error, { extra: context });
}

export function captureMessage(
  message: string,
  level: "info" | "warning" | "error" = "info",
): void {
  sentry?.captureMessage(message, level);
}

/**
 * `setUser` was exported for parity with the Sentry SDK shape, but
 * calling it with `{ email }` flips Apple's crash-data declaration from
 * Unlinked → Linked (declared `NSPrivacyCollectedDataTypeLinked = false`
 * in `PrivacyInfo.xcprivacy`). To avoid an accidental privacy-manifest
 * regression, every caller is required to hash the email first. Pass
 * `null` to clear.
 */
export function setUser(user: { id?: string; emailHash?: string } | null): void {
  if (!user) {
    sentry?.setUser(null);
    return;
  }
  // Only ever forward the opaque id + the *hashed* email; never the
  // plaintext address. The id is still pseudonymous because the server
  // owns the id → email mapping.
  sentry?.setUser({ id: user.id, email: user.emailHash });
}
