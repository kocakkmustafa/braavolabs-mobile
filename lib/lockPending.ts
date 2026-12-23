import { validTarget } from "./approvalTarget";

/** The server's mark on an unpaged list that holds more rows than it sent. */
export const listCut = (headers: { get(name: string): string | null }) => headers.get("X-Result-Truncated") !== null;

/**
 * MOB-11: the lock-screen pending count may never exceed what the
 * authenticated PENDING approval list (the list an approval push resolves
 * against, see approvalTarget.ts) can account for. A push payload, the
 * aggregate health counter alone, or a malformed list never feeds the lock
 * screen. Returns null when the list cannot be trusted; the caller then
 * publishes nothing. Rows past expiresAt (device clock) are not counted: the
 * count may understate, never overstate. The list is the unpaged default read; when the
 * server says it cut that list, the number is not known and nothing is published. This is state binding only: it
 * carries no approval content, ids or tokens out of the app.
 */
export function boundPendingCount(healthPending: unknown, rows: unknown, now: number, cut: boolean): number | null {
  if (cut || !Number.isSafeInteger(healthPending) || (healthPending as number) < 0 || !Array.isArray(rows)) return null;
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
