import type { AuthSessionSnapshot } from "./api";
import type { BoundEffect, SignedDecision } from "./executionResult";
import type { PostWatch, ReadReceipt } from "./pairedDecision";

// ONY-01: the life of one phone decision, outside the screen. The approval
// screen only draws what this module says, so that leaving and coming back
// (also by Back and a new tap on the same notification) never loses the
// decision, never shows "link failed" while the answer is still on its way or
// was lost, and never lets the decision be made twice.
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
  // Nothing was sent or recorded: the screen goes its normal way. `say`: the request is still open, and why.
  | Readonly<{ state: "none"; say?: string }>
  | Readonly<{ state: "pending"; choice: Choice }> // sent, answer not in yet: say so, no buttons
  // Sent, but whether it arrived is not known: say so. lookUpDecision reads its receipt.
  | Readonly<{ state: "unknown"; choice: Choice; looking: boolean }>
  | Readonly<{ state: "done"; choice: Choice; effect: BoundEffect | null; signed: SignedDecision | null }>;

type Entry = {
  approvalId: string; who: Who; phone: PhoneLike; choice: Choice; effect: BoundEffect | null;
  view: DecisionView; read: ReadReceipt | null; listeners: Set<(view: DecisionView) => void>;
};
const records = new Map<string, Entry>();
// An answer that was not recorded when the server was asked can still arrive after that. Each keeps the reader of its
// own receipt, which is asked again before anything else is said about this approval.
type Lost = Readonly<{ who: Who; phone: PhoneLike; choice: Choice; effect: BoundEffect | null; read: ReadReceipt }>;
const lost = new Map<string, readonly Lost[]>();
const lostOf = (approvalId: string, who: Who, phone: PhoneLike) =>
  (lost.get(approvalId) ?? []).filter(l => l.phone === phone && !phone.signal.aborted && sameWho(l.who, who));
/** The outcome of an earlier answer of this person that did arrive, if one did. It only reads. */
async function arrivedLate(approvalId: string, owner: AuthSessionSnapshot, phone: PhoneLike) {
  for (const { choice, effect, read } of lostOf(approvalId, owner, phone)) {
    const signed = await read(owner).catch(() => null);
    if (signed) return Object.freeze({ state: "done" as const, choice, effect, signed });
  }
  return null;
}
/** The request can no longer be read. True when an answer of this person is known or on its way: the next visit shows it. */
export async function settledByEarlier(approvalId: string, owner: AuthSessionSnapshot, phone: PhoneLike): Promise<boolean> {
  const late = await arrivedLate(approvalId, owner, phone);
  const record = late && begin(approvalId, late.choice, late.effect, owner, phone);
  if (record) tell(record, late);
  return (find(approvalId, owner, phone)?.view.state ?? "none") !== "none";
}
const NONE: DecisionView = Object.freeze({ state: "none" });
/** After a tap from which nothing was sent. */
export const NOT_SENT = "approvals.waiting.notSent";
/** The answer left the phone and was turned away. */
export const NOT_TAKEN = "approvals.waiting.notTaken";
/** The person's own setting blocks new AI requests, so the yes stayed on this phone. A no is never held back. */
export const NOT_ALLOWED = "chat.errOfflineBlocked";
/** The answer was lost, but the server still shows the request as undecided. */
export const NOT_RECORDED = "approvals.waiting.notRecorded";

const sameWho = (a: Who, b: Who) => !!a.userId && !!a.tenantId && a.userId === b.userId && a.tenantId === b.tenantId &&
  a.generation === b.generation;
const whoOf = (o: Who): Who => Object.freeze({ userId: o.userId, tenantId: o.tenantId, generation: o.generation });

function drop(record: Entry, view: DecisionView = NONE) {
  if (records.get(record.approvalId) === record) records.delete(record.approvalId);
  record.view = view;
  for (const listener of [...record.listeners]) listener(view);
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

// Reserves the decision before it is signed. It counts as on its way only from the
// POST on: until then nothing was sent, and leaving the screen stops it. Returns
// null when one already exists for this approval and phone session: a decision is never made twice.
function begin(approvalId: string, choice: Choice, effect: BoundEffect | null, owner: Who, phone: PhoneLike): Entry | null {
  if (find(approvalId, owner, phone)) return null;
  const old = records.get(approvalId);
  if (old) drop(old);
  const record: Entry = { approvalId, who: whoOf(owner), phone, choice, effect, view: NONE, read: null, listeners: new Set() };
  records.set(approvalId, record);
  // The end of the phone session (sign-out, unpairing) removes the record itself.
  phone.signal.addEventListener("abort", () => {
    drop(record);
    if (lost.get(approvalId)?.some(l => l.phone === phone)) lost.delete(approvalId);
  }, { once: true });
  if (phone.signal.aborted) { drop(record); return null; }
  return record;
}

function tell(record: Entry, view: DecisionView) {
  if (records.get(record.approvalId) !== record) return;
  record.view = view;
  for (const listener of [...record.listeners]) listener(view);
}

export type VisitHandle = Readonly<{ view: DecisionView; stop(): void }>;

// A visit to the approval screen. `onChange` is told when a sent decision settles
// (done), stays without an answer (unknown) or did not happen (none).
export function visitDecision(approvalId: string, owner: Who, phone: PhoneLike, onChange: (view: DecisionView) => void): VisitHandle {
  const record = find(approvalId, owner, phone);
  // Reserved but not sent: only the visit that asked can still send it, so there is nothing to follow.
  if (!record || record.view.state === "none") return { view: NONE, stop() {} };
  record.listeners.add(onChange);
  return { view: record.view, stop() { record.listeners.delete(onChange); } };
}

// Asks the server what became of a decision whose answer was lost. One read at a
// time; it reads the receipt and never decides. Without a receipt, `stillOpen` reads the request itself: when the
// server still shows it, nobody has decided, and the person may answer again. Otherwise it stays unknown.
export async function lookUpDecision(approvalId: string, owner: AuthSessionSnapshot, phone: PhoneLike,
  stillOpen?: () => Promise<boolean>): Promise<void> {
  const record = find(approvalId, owner, phone);
  if (!record?.read || record.view.state !== "unknown" || record.view.looking) return;
  const { choice, effect } = record;
  tell(record, Object.freeze({ state: "unknown", choice, looking: true }));
  const signed = await record.read(owner).catch(() => null);
  const late = signed ? null : await arrivedLate(approvalId, owner, phone);
  if (late) { tell(record, late); return; }
  if (!signed && await stillOpen?.().catch(() => false)) {
    if (records.get(approvalId) !== record) return;
    lost.set(approvalId, [...lostOf(approvalId, record.who, record.phone),
      Object.freeze({ who: record.who, phone: record.phone, choice, effect, read: record.read })]);
    drop(record, Object.freeze({ state: "none", say: NOT_RECORDED }));
    return;
  }
  tell(record, Object.freeze(signed ? { state: "done", choice, effect, signed } : { state: "unknown", choice, looking: false }));
}

type Reviewed = Readonly<{
  execution: BoundEffect | null;
  decide(choice: Choice, visible: () => boolean, onReceipt?: (receipt: SignedDecision) => void, watch?: PostWatch): Promise<boolean>;
}>;

// Makes the decision. `visible` stops it only before the POST (the screen is
// still there and the grant not expired); `here` says whether this very visit is
// still on screen afterwards, which decides only whether what is known is drawn.
// The record is settled either way, so a later visit sees it. `say`: nothing was recorded and the request
// is still open; the sentence for that.
export async function submitDecision(args: {
  id: string; owner: AuthSessionSnapshot; phone: PhoneLike; review: Reviewed; choice: Choice;
  visible: () => boolean; here: () => boolean;
}): Promise<{ ok: boolean; known: boolean; show: boolean; signed: SignedDecision | null; say?: string }> {
  const { id, owner, phone, review, choice } = args;
  const record = begin(id, choice, review.execution, owner, phone);
  // Another answer is there: one that was sent is what the screen shows, one that is still being signed is not.
  if (!record) {
    const sent = find(id, owner, phone)?.view.state;
    const known = !!sent && sent !== "none";
    return { ok: false, known, show: known && args.here(), signed: null };
  }
  const box: { signed: SignedDecision | null; say?: string } = { signed: null };
  // Only an execution grant hands on its receipt: a step review has no result to match.
  const ok = await review.decide(choice, args.visible, review.execution ? signed => { box.signed = signed; } : undefined, {
    sent(read) { record.read = read; tell(record, Object.freeze({ state: "pending", choice })); },
    refused(say) { record.read = null; box.say = say; },
  }).catch(() => false);
  if (ok) tell(record, Object.freeze({ state: "done", choice, effect: review.execution, signed: box.signed }));
  // It went out and no receipt came back, so it may be decided: not "failed", and never sent again by itself.
  else if (record.read) tell(record, Object.freeze({ state: "unknown", choice, looking: false }));
  else {
    // Nothing of this one counts. An earlier one may be why.
    const late = await arrivedLate(id, args.owner, phone);
    if (late) tell(record, late); else drop(record, Object.freeze({ state: "none", say: box.say ?? NOT_SENT }));
  }
  const known = record.view.state !== "none"; // sent: the outcome, or that it is not known
  return { ok, known, show: known && args.here(), signed: box.signed, ...(!known && box.say && { say: box.say }) };
}

export function forgetAllDecisions(): void {
  lost.clear();
  for (const record of [...records.values()]) drop(record);
}
