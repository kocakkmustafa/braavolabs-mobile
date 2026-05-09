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
      // Don't capture passwords or push tokens — strip them from
      // breadcrumbs before sending.
      beforeBreadcrumb: (crumb: { data?: { body?: string } }) => {
        if (typeof crumb?.data?.body === "string") {
          crumb.data.body = crumb.data.body
            .replace(/("password"\s*:\s*)"[^"]*"/g, '$1"[redacted]"')
            .replace(/("token"\s*:\s*)"[^"]*"/g, '$1"[redacted]"');
        }
        return crumb;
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

export function setUser(user: { id?: string; email?: string } | null): void {
  sentry?.setUser(user);
}
