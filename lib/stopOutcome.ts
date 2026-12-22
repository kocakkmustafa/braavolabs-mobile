import type { AuthSessionSnapshot } from "./api";
import type { StopRecord } from "./signedStop";

// AJS-08. What became of the signed Stop record of each run, so that leaving the
// run screen does not lose it. In memory only, for one account at a time. Only
// signedStop.ts writes here; a screen reads and subscribes.
export type StopOutcome = StopRecord | "signing";

type Account = Pick<AuthSessionSnapshot, "generation" | "userId" | "tenantId">; // never the token
let account: Account | null = null;
const outcomes = new Map<string, StopOutcome>();
const listeners = new Set<() => void>();

// The token may rotate inside one sign-in; the generation may not.
const same = (a: Account | null, b: AuthSessionSnapshot) => !!a && !!b.token && !!b.userId &&
  a.generation === b.generation && a.userId === b.userId && a.tenantId === b.tenantId;

export function noteStop(owner: AuthSessionSnapshot, runId: string, outcome: StopOutcome) {
  if (!same(account, owner)) {
    // Generations only grow: a late answer of an earlier sign-in must not push out the present one.
    if (account && owner.generation <= account.generation) return;
    outcomes.clear();
    account = { generation: owner.generation, userId: owner.userId, tenantId: owner.tenantId };
  }
  outcomes.set(runId, outcome);
  listeners.forEach(fn => fn());
}

export function stopOutcome(owner: AuthSessionSnapshot, runId: string): StopOutcome | null {
  return same(account, owner) ? outcomes.get(runId) ?? null : null;
}

export function onStopOutcome(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
