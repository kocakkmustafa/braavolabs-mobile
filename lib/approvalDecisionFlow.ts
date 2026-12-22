import type { BoundEffect, SignedDecision } from "./executionResult";

// ONY-01: the life of one phone decision, outside the screen. The approval
// screen only draws what this module says, so that leaving and coming back
// (also by Back and a new tap on the same notification) never loses the
// decision, never shows "link failed" while the answer is still on its way, and
// never lets the decision be made twice.
//
// In memory only. A record is tied to the approval, the account (user, company,
// sign-in generation) and the phone session; it is dropped when that phone
// session ends (the module itself listens), so nothing outlives a sign-out.
// It holds identifiers and the verified receipt, never a token or a result: the
// result is read from the server again each time it is shown.
type Choice = "APPROVED" | "REJECTED";
type Who = Readonly<{ userId: string | null; tenantId: string | null; generation: number }>;
type PhoneLike = Readonly<{ signal: AbortSignal }>;

export type DecisionView =
  | Readonly<{ state: "none" }> // nothing known: the screen goes its normal way
  | Readonly<{ state: "pending"; choice: Choice }> // sent, answer not in yet: say so, no buttons
  | Readonly<{ state: "done"; choice: Choice; effect: BoundEffect | null; signed: SignedDecision | null }>;

type Entry = { approvalId: string; who: Who; phone: PhoneLike; view: DecisionView; listeners: Set<(view: DecisionView) => void> };
const records = new Map<string, Entry>();
const NONE: DecisionView = Object.freeze({ state: "none" });

const sameWho = (a: Who, b: Who) => !!a.userId && !!a.tenantId && a.userId === b.userId && a.tenantId === b.tenantId &&
  a.generation === b.generation;
const whoOf = (o: Who): Who => Object.freeze({ userId: o.userId, tenantId: o.tenantId, generation: o.generation });

function drop(record: Entry) {
  if (records.get(record.approvalId) === record) records.delete(record.approvalId);
  record.view = NONE;
  for (const listener of [...record.listeners]) listener(NONE);
  record.listeners.clear();
}

function find(approvalId: string, owner: Who, phone: PhoneLike): Entry | null {
  const record = records.get(approvalId);
  if (!record) return null;
  if (record.phone.signal.aborted || !sameWho(record.who, owner)) {
    // Another sign-in or an ended phone session never sees it, and it is gone.
    drop(record);
    return null;
  }
  return record.phone === phone ? record : null;
}

// Marks a decision as on its way. Returns null when one already exists for this
// approval and phone session: a decision is never made twice.
function begin(approvalId: string, choice: Choice, owner: Who, phone: PhoneLike): Entry | null {
  if (find(approvalId, owner, phone)) return null;
  const old = records.get(approvalId);
  if (old) drop(old);
  const record: Entry = { approvalId, who: whoOf(owner), phone, view: Object.freeze({ state: "pending", choice }), listeners: new Set() };
  records.set(approvalId, record);
  // The end of the phone session (sign-out, unpairing) removes the record itself.
  phone.signal.addEventListener("abort", () => drop(record), { once: true });
  if (phone.signal.aborted) { drop(record); return null; }
  return record;
}

function finish(record: Entry, view: DecisionView) {
  if (records.get(record.approvalId) !== record) return;
  record.view = view;
  for (const listener of [...record.listeners]) listener(view);
}

export type VisitHandle = Readonly<{ view: DecisionView; stop(): void }>;

// A visit to the approval screen. `onChange` is told when a pending decision
// settles (done) or turns out not to have happened (none).
export function visitDecision(approvalId: string, owner: Who, phone: PhoneLike, onChange: (view: DecisionView) => void): VisitHandle {
  const record = find(approvalId, owner, phone);
  if (!record) return { view: NONE, stop() {} };
  record.listeners.add(onChange);
  return { view: record.view, stop() { record.listeners.delete(onChange); } };
}

type Reviewed = Readonly<{
  execution: BoundEffect | null;
  decide(choice: Choice, visible: () => boolean, onReceipt?: (receipt: SignedDecision) => void): Promise<boolean>;
}>;

// Makes the decision. `visible` stops it only before the POST (the screen is
// still there and the grant not expired); `here` says whether this very visit is
// still on screen afterwards, which decides only whether the outcome is drawn.
// The record is settled either way, so a later visit sees it.
export async function submitDecision(args: {
  id: string; owner: Who; phone: PhoneLike; review: Reviewed; choice: Choice;
  visible: () => boolean; here: () => boolean;
}): Promise<{ ok: boolean; show: boolean; signed: SignedDecision | null }> {
  const { id, owner, phone, review, choice } = args;
  const record = begin(id, choice, owner, phone);
  if (!record) return { ok: false, show: false, signed: null };
  const box: { signed: SignedDecision | null } = { signed: null };
  // Step reviews decide exactly as before; only an execution grant hands on its receipt.
  const ok = await (review.execution
    ? review.decide(choice, args.visible, signed => { box.signed = signed; })
    : review.decide(choice, args.visible)).catch(() => false);
  if (ok) finish(record, Object.freeze({ state: "done", choice, effect: review.execution, signed: box.signed }));
  else drop(record);
  return { ok, show: ok && args.here(), signed: box.signed };
}

export function forgetAllDecisions(): void {
  for (const record of [...records.values()]) drop(record);
}
