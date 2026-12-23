import type { AuthSessionSnapshot } from "./api";
import { isKnownRunStatus, isLiveRunStatus } from "./runStatus";
import type { StopRecord } from "./signedStop";

// AJS-08. What became of the signed Stop record of each run, so that leaving the
// run screen does not lose it. In memory only, for one account at a time. Only
// signedStop.ts writes here; a screen reads and subscribes.
export type StopOutcome = StopRecord | "signing";

type Account = Pick<AuthSessionSnapshot, "generation" | "userId" | "tenantId">; // never the token
let account: Account | null = null;
const outcomes = new Map<string, StopOutcome>();
// When a run with an outcome was seen to have ended, and the runs whose outcome is over because they work again.
const ended = new Map<string, number>();
const over = new Set<string>();
const listeners = new Set<() => void>();

// The token may rotate inside one sign-in; the generation may not.
const same = (a: Account | null, b: AuthSessionSnapshot) => !!a && !!b.token && !!b.userId &&
  a.generation === b.generation && a.userId === b.userId && a.tenantId === b.tenantId;

/** False when the outcome is not kept: it belongs to an earlier sign-in, or to a Stop before the run worked again. */
export function noteStop(owner: AuthSessionSnapshot, runId: string, outcome: StopOutcome): boolean {
  if (!same(account, owner)) {
    // Generations only grow: a late answer of an earlier sign-in must not push out the present one.
    if (account && owner.generation <= account.generation) return false;
    outcomes.clear();
    ended.clear();
    over.clear();
    account = { generation: owner.generation, userId: owner.userId, tenantId: owner.tenantId };
  }
  if (outcome === "signing") { ended.delete(runId); over.delete(runId); } // a new Stop
  else if (over.has(runId)) return false;
  outcomes.set(runId, outcome);
  listeners.forEach(fn => fn());
  return true;
}

/**
 * What the server says about the run, and when it was asked. Once the run has ended, an
 * outcome is about that Stop: when the same run works again it is over, also for a late
 * answer. A read asked before the end was known proves nothing about working again.
 */
export function noteRunStatus(owner: AuthSessionSnapshot, runId: string, status: string, askedAt = Date.now()) {
  if (!same(account, owner) || !outcomes.has(runId) || !isKnownRunStatus(status)) return;
  const end = ended.get(runId);
  if (!isLiveRunStatus(status)) { if (end === undefined) ended.set(runId, Date.now()); return; }
  if (end === undefined || askedAt <= end) return;
  outcomes.delete(runId);
  ended.delete(runId);
  over.add(runId);
  listeners.forEach(fn => fn());
}

export function stopOutcome(owner: AuthSessionSnapshot, runId: string): StopOutcome | null {
  return same(account, owner) ? outcomes.get(runId) ?? null : null;
}

export function onStopOutcome(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
