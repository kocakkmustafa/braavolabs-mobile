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
 * Nothing is started or sent before the person says yes (`setCrashReportsAllowed`).
 *
 * Used as:
 *   import { setCrashReportsAllowed, captureException } from "@/lib/observability";
 *   setCrashReportsAllowed(yes); // lib/crashReports.ts follows the person's setting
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
  close: () => Promise<void>;
  getGlobalScope: () => { clear: () => unknown };
  getIsolationScope: () => { clear: () => unknown };
  getCurrentScope: () => { clear: () => unknown };
};

let sentry: SentryShim | null = null;
let sentryReady = false;
let allowed = false;
let closing: Promise<void> | null = null;

/**
 * Keys whose values we strip from any breadcrumb / event body before it
 * leaves the device. `password` / `token` already covered the obvious
 * cases, but the API also carries `refreshToken`, `Authorization` bearer
 * headers, `apiKey`, IAP `receipt` blobs, user `email`, and `name` —
 * all of which would otherwise ride into Sentry. Crash data is declared
 * Unlinked in `PrivacyInfo.xcprivacy`; sending PII would silently break
 * that declaration.
 */
const sensitiveKeys = new Set([
  "password", "passwordhash", "token", "refreshtoken", "accesstoken",
  "authorization", "bearer", "apikey", "receipt", "transactionreceipt",
  "purchasetoken", "secret", "webhooksecret", "email", "phone", "name",
  "idtoken", "identitytoken", "codeverifier", "appleauthorizationcode",
  "pushtoken", "expopushtoken", "originaltransactionid", "transactionid",
  "url", "httpurl", "urlfull", "urlquery", "querystring", "referer",
  "handle", "secondstephandle",
  "cookie", "setcookie", "xapikey", "xauthtoken",
]);

function sensitive(key: string): boolean {
  return sensitiveKeys.has(key.toLowerCase().replace(/[-_.]/g, ""));
}

function redactString(value: string): string {
  // A serialized field can contain escaped quotes or a nested object.
  // Drop the whole message instead of guessing where the private value ends.
  const normalized = value.replaceAll("\\", "");
  if (/(?:https?|braavolabs):\/\//i.test(normalized)) return "[redacted]";
  if (/"code"\s*:/i.test(normalized) && /"(?:state|handle)"\s*:/i.test(normalized)) return "[redacted]";
  for (const match of normalized.matchAll(/"([a-z_.-]+)"\s*:|[?&]([a-z_.-]+)=/gi)) {
    if (sensitive(match[1] ?? match[2])) return "[redacted]";
  }
  return value.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]");
}

function deepRedact(value: unknown, depth = 0, path = new WeakSet<object>()): unknown {
  if (depth > 12) return "[redacted]";
  if (typeof value === "string") return redactString(value);
  if (!value || typeof value !== "object") return value;
  if (path.has(value)) return "[redacted]";
  path.add(value);
  try {
    if (Array.isArray(value)) return value.map(item => deepRedact(item, depth + 1, path));
    const oauth = "codeVerifier" in value || "redirectUri" in value || ("code" in value && ("state" in value || "handle" in value));
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
      const hide = sensitive(key) || (oauth && /^(code|state)$/i.test(key));
      return [key, hide ? "[redacted]" : deepRedact(child, depth + 1, path)];
    }));
  } finally {
    path.delete(value);
  }
}

/** Events pass only while the yes stands; what a closing SDK still holds is dropped. */
function outgoing(event: Record<string, unknown>): unknown {
  return allowed ? deepRedact(event) : null;
}

/** The scopes outlive the SDK: without this, steps recorded under an earlier yes ride along after a new one. */
function forgetSteps(sdk: SentryShim): void {
  for (const scope of [sdk.getGlobalScope(), sdk.getIsolationScope(), sdk.getCurrentScope()]) scope.clear();
}

export async function setCrashReportsAllowed(yes: boolean): Promise<void> {
  allowed = yes;
  if (yes) return initObservability();
  if (closing) await closing;
  if (!sentryReady || !sentry) return;
  const sdk = sentry;
  sentry = null;
  sentryReady = false;
  closing = Promise.resolve(sdk.close?.()).catch(() => {}).then(() => {
    forgetSteps(sdk);
    closing = null;
  });
  await closing;
}

async function initObservability(): Promise<void> {
  // An SDK that is still closing would take the native side of a new one down with it.
  if (closing) await closing;
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn || sentryReady || !allowed) return;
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
      // The setting promises reports of crashes and errors: no timing traces, no session records, no drop
      // counts, no freeze reports. The native side keeps no web request trail of its own: it would not pass
      // the filters below.
      enableNative: true,
      enableAutoSessionTracking: false,
      sendClientReports: false,
      enableAppHangTracking: false,
      enableNetworkBreadcrumbs: false,
      // Strip secrets + PII from breadcrumb bodies. The redaction list
      // matches the web's pino redaction list so the two sides agree on
      // what's safe to log.
      beforeBreadcrumb: (crumb: Record<string, unknown>) => outgoing(crumb),
      // beforeSend gets the whole JavaScript event right before transmit —
      // last line of defence for anything beforeBreadcrumb missed (e.g.
      // captured exception messages that interpolate a token). A native
      // crash report is written and sent by the native side and does not
      // pass it; the steps it carries from here passed beforeBreadcrumb.
      beforeSend: (event: Record<string, unknown>) => outgoing(event),
      // Performance telemetry uses separate callbacks from error reports.
      beforeSendTransaction: (event: Record<string, unknown>) => outgoing(event),
      beforeSendSpan: (span: Record<string, unknown>) => deepRedact(span),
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
