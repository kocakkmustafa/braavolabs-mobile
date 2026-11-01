import type { Locale } from "./localeRegistry";

interface LocaleSyncRequest {
  locale: Locale;
  pushToken: string;
  getAuthToken: () => string | null;
  shouldContinue: () => boolean;
}

/** Serializes metadata only. It never acquires a device token or asks OS permission. */
export function createPushLocaleSynchronizer(update: (authToken: string, pushToken: string, locale: Locale) => Promise<boolean>) {
  let tail: Promise<boolean> = Promise.resolve(false);
  let version = 0;
  return {
    enqueue(request: LocaleSyncRequest): Promise<boolean> {
      const current = ++version;
      const pending = tail.catch(() => false).then(async () => {
        if (current !== version || !request.shouldContinue()) return false;
        const authToken = request.getAuthToken();
        if (!authToken) return false;
        const accepted = await update(authToken, request.pushToken, request.locale);
        return accepted && current === version && request.shouldContinue();
      }).catch(() => false);
      tail = pending;
      return pending;
    },
    invalidate(): void { version++; },
  };
}
