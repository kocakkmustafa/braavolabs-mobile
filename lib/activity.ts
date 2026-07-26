/**
 * Activity feed filtering — pure core.
 *
 * The dashboard's "Activity" section renders the tenant's AUDIT LOG, which
 * records reads as well as writes. The app itself polls `/companies` on
 * several screens, so simply walking around the app wrote a `company.list`
 * entry every few seconds: one minute of ordinary navigation pushed every
 * real business event (run completed, step finished, approval requested) off
 * a 10-row feed and replaced it with eight identical "Viewed" lines (seen
 * live 2026-07-26).
 *
 * The audit log is right to record those — it is an audit log. The feed is
 * answering a different question: "what happened to my business while I was
 * away?" A read the user performed themselves, seconds ago, is never that.
 *
 * So the filter lives here, on the client, and is deliberately conservative:
 * it drops read-shaped verbs and NOTHING else. Anything unrecognised stays,
 * because a feed that hides an event it did not understand is worse than a
 * noisy one.
 */

/** Verbs that mean "someone looked at something". */
const READ_VERBS = new Set(["list", "get", "view", "viewed", "read", "fetch", "search", "export"]);

/**
 * True when an audit action is a read the user performed, not something that
 * happened to their business.
 *
 * `auth.login` is intentionally NOT noise: a sign-in is a security-relevant
 * event the owner should see in their own feed, and it happens once a
 * session rather than once a poll.
 */
export function isNoiseAction(action: string): boolean {
  const verb = String(action ?? "").split(".").pop();
  return verb ? READ_VERBS.has(verb.toLowerCase()) : false;
}

export function filterActivity<T extends { action: string }>(logs: readonly T[], limit: number): T[] {
  return logs.filter((l) => !isNoiseAction(l.action)).slice(0, limit);
}
