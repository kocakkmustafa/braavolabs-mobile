import { validTarget } from "./approvalTarget";

/**
 * MOB-11: the lock-screen pending count may never exceed what the
 * authenticated PENDING approval list (the list an approval push resolves
 * against, see approvalTarget.ts) can account for. A push payload, the
 * aggregate health counter alone, or a malformed list never feeds the lock
 * screen. Returns null when the list cannot be trusted; the caller then
 * publishes nothing. This is state binding only: it is not push delivery
 * (BRA-047) and carries no approval content, ids or tokens out of the app.
 */
export function boundPendingCount(healthPending: unknown, rows: unknown, now: number): number | null {
  if (!Number.isSafeInteger(healthPending) || (healthPending as number) < 0 || !Array.isArray(rows)) return null;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") return null;
    const { id, status, expiresAt } = row as { id?: unknown; status?: unknown; expiresAt?: unknown };
    if (!validTarget(id) || seen.has(id)) return null;
    seen.add(id);
    if (status !== "PENDING") return null;
    if (typeof expiresAt === "string") {
      const at = Date.parse(expiresAt);
      if (Number.isFinite(at) && at <= now) seen.delete(id);
    }
  }
  return Math.min(healthPending as number, seen.size);
}
