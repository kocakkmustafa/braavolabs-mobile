import { validTarget } from "./approvalTarget";

/**
 * MOB-11: the lock-screen pending count may never exceed what the
 * authenticated PENDING approval list (the list an approval push resolves
 * against, see approvalTarget.ts) can account for. A push payload, the
 * aggregate health counter alone, or a malformed list never feeds the lock
 * screen. Returns null when the list cannot be trusted; the caller then
 * publishes nothing. Rows past expiresAt (device clock) are not counted: the
 * count may understate, never overstate. The list is the unpaged default read; if the
 * server truncates it the count is the visible page, again never an overstatement. This is state binding only: it is not push delivery
 * (BRA-047) and carries no approval content, ids or tokens out of the app.
 */
export function boundPendingCount(healthPending: unknown, rows: unknown, now: number): number | null {
  if (!Number.isSafeInteger(healthPending) || (healthPending as number) < 0 || !Array.isArray(rows)) return null;
  const seen = new Set<string>();
  let expired = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") return null;
    const { id, status, expiresAt } = row as { id?: unknown; status?: unknown; expiresAt?: unknown };
    if (!validTarget(id) || seen.has(id)) return null;
    seen.add(id);
    if (status !== "PENDING") return null;
    if (expiresAt !== undefined && expiresAt !== null) {
      const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
      if (!Number.isFinite(at)) return null;
      if (at <= now) expired++;
    }
  }
  return Math.min(healthPending as number, seen.size - expired);
}
