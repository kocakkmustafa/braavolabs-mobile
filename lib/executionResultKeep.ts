import type { BoundEffect, SignedDecision } from "./executionResult";

// ONY-01: what the phone keeps, in memory only, so that leaving the approval
// screen (blur, background) and coming back does not lose the outcome of a
// signed execution decision. Only the identifiers of the signed effect and the
// verified receipt are kept; never a token and never a result. The result is
// always read again from the server on return, so it is never inferred from
// what was shown before. One slot: the most recent tap, for the account that
// made the decision. A different tap, another account, sign-out or the end of
// the phone session drops it.
type Who = Readonly<{ userId: string | null; tenantId: string | null; generation: number }>;
export type KeptDecision = Readonly<{
  tap: string; approvalId: string; choice: "APPROVED" | "REJECTED";
  effect: BoundEffect; signed: SignedDecision; who: Who;
  // The phone session that decided; a later session never sees this record.
  phone: Readonly<{ signal: AbortSignal }>;
}>;

let kept: KeptDecision | undefined;

const sameWho = (a: Who, b: Who) => !!a.userId && !!a.tenantId && a.userId === b.userId && a.tenantId === b.tenantId && a.generation === b.generation;

export function keepDecision(entry: Omit<KeptDecision, "who">, owner: Who): void {
  kept = Object.freeze({ ...entry, who: Object.freeze({ userId: owner.userId, tenantId: owner.tenantId, generation: owner.generation }) });
}

// The kept decision for exactly this link, this tap and this account, else nothing.
export function readKeptDecision(approvalId: string, tap: string, owner: Who, phone: object): KeptDecision | null {
  if (!kept) return null;
  if (kept.phone.signal.aborted) { kept = undefined; return null; }
  if (kept.phone !== phone) return null;
  if (kept.approvalId !== approvalId || kept.tap !== tap || !sameWho(kept.who, owner)) {
    if (!sameWho(kept.who, owner)) kept = undefined;
    return null;
  }
  return kept;
}

export function forgetKeptDecision(): void {
  kept = undefined;
}
