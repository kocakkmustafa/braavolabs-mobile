import { parseAuditReceipt } from "./auditReceipt";
import { ApiError, apiFetch, isSnapshotSessionCurrent, OfflineBlockedError, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { budgetKey } from "./approvalOpen";
import { chatAsk, endChatAsk } from "./approvalTarget";
import { NOT_RECORDED } from "./approvalDecisionFlow";
import { SHOWS } from "./computerReview";

export type Choice = "APPROVED" | "REJECTED";
export type VerifiedFields = Readonly<{
  tenantId: string; userId: string; deviceId: string; keyId: string; sessionId: string;
  runId: string; approvalId: string; actionId: string; actionHash: string; nonce: string; expiresAtMs: number;
}>;

type Receipt = Readonly<{ decision: Choice; decidedAtMs: number }>;
/** Reads the receipt of a sent decision, for the account as it is now (its token may have rotated).
 * Null when there is none to read, it does not match, or the read failed. It never decides.
 * `earlier`: another answer this person sent before, whose receipt was not there yet; it may be the one that stands. */
export type ReadReceipt = (viewer: AuthSessionSnapshot, earlier?: Choice) => Promise<Receipt | null>;
/** `sent`: the decide POST leaves now, so from here on the decision may have arrived.
 * `refused`: the server or this phone turned that POST away before anything was decided. `say`: the sentence for a
 * request that stays open: the budget has no room or cannot be read, or the server did not take the answer. */
export type PostWatch = Readonly<{ sent(read: ReadReceipt): void; refused(say?: string): void }>;

// Answers that come before the decision is looked at. 404 is not one of them: the server
// gives it for every other reason, also for a POST the HTTP stack sent a second time after
// the first had arrived. A timeout, a 5xx or an odd reply prove nothing either.
const turnedAway = (e: unknown) => e instanceof OfflineBlockedError ||
  (e instanceof ApiError && [400, 401, 403, 426, 429].includes(e.status));

/** A signature the server did not take up because of the budget: what was signed, and the signature. */
type Held = Readonly<{ input: string; signature: string }>;
const attempts = new WeakMap<PhoneSession, Map<string, Held | null>>();

// One attempt at a time per approval in this phone session: `null` while it runs, and for good once the server
// has confirmed it. In every other case the lock opens again when the attempt ends, so that a later tap, above all a
// no, is never held up. Every attempt starts with the server's own reading of the request, which it only gives while
// nobody has decided, so an answer that did arrive after all is not answered twice. After an answer about the budget
// the same choice sends the same signature while it is valid; the other choice is signed for itself. Never sent again
// without a tap.
// Both reads must match the original displayed snapshot and its full binding.
export async function submitReview(id: string, decision: Choice, owner: AuthSessionSnapshot,
  phone: PhoneSession, current: () => boolean, reread: () => Promise<VerifiedFields | null>,
  onReceipt?: (receipt: Receipt) => void, watch?: PostWatch) {
  let opens: (() => void) | undefined;
  try {
    const handle = phone.handle();
    const { token } = owner;
    const live = () => current() && phoneMatches(phone, owner) && phone.handle() === handle;
    if (!token || !handle || handle === token || !/^[a-f0-9]{64}$/.test(handle) ||
        !/^p16_[0-9a-f-]{36}$/.test(id) || !phone.confirmDecision || !live() ||
        (decision !== "APPROVED" && decision !== "REJECTED") || process.env.EXPO_PUBLIC_MOCK === "1") return false;
    const seen = attempts.get(phone) ?? new Map<string, Held | null>();
    const held = seen.get(id);
    if (held === null) return false;
    seen.set(id, null);
    // An answer that does not leave the phone (stopped, or its signing cancelled) takes nothing away.
    let keep: Held | undefined = held;
    opens = () => { if (keep) seen.set(id, keep); else seen.delete(id); };
    attempts.set(phone, seen);
    const fields = await reread();
    if (!fields) return false;
    const payload = { ...fields, decision };
    const { tenantId, userId, deviceId, keyId, sessionId, runId, approvalId, actionId, actionHash, nonce, expiresAtMs } = payload;
    const valid = () => live() && owner.token === token && phone.credential?.()?.deviceId === deviceId && phone.credential?.()?.keyId === keyId &&
      owner.userId === userId && owner.tenantId === tenantId && approvalId === id && expiresAtMs > Date.now();
    // After the POST the decision is on the server. From then on the screen may no
    // longer stop the read of its receipt: only account, token, pairing and identity
    // may. The screen decides afterwards whether the outcome is shown.
    const boundTo = (who: AuthSessionSnapshot) => isSnapshotSessionCurrent(who) && phoneMatches(phone, who) && phone.handle() === handle &&
      phone.credential?.()?.deviceId === deviceId && phone.credential?.()?.keyId === keyId &&
      who.userId === userId && who.tenantId === tenantId && approvalId === id;
    const bound = () => boundTo(owner) && owner.token === token;
    // Acknowledgement alone is insufficient. Read the immutable #700 projection
    // in a fresh authorized transaction. No phone secret, local cache or resume.
    const readReceipt: ReadReceipt = async (viewer, earlier) => {
      try {
        const reading = viewer.token;
        if (!reading || !boundTo(viewer)) return null;
        const receipt = parseAuditReceipt(await apiFetch<unknown>("/approvals/paired/receipt", {
          token: reading, signal: phone.signal, method: "POST", body: JSON.stringify({ approvalId: id }),
          cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
          headers: { "Cache-Control": "no-store" },
        }));
        return boundTo(viewer) && viewer.token === reading && receipt && (receipt.decision === decision || receipt.decision === earlier) && receipt.decidedAtMs < expiresAtMs
          ? Object.freeze({ decision: receipt.decision, decidedAtMs: receipt.decidedAtMs }) : null;
      } catch { return null; }
    };
    if (!valid()) return false;
    const protocol = "braavo.signed-approval", version = 1, algorithm = "ES256";
    const input = JSON.stringify([protocol, version, algorithm, tenantId, userId, deviceId, keyId,
      sessionId, runId, approvalId, actionId, actionHash, nonce, expiresAtMs, decision]);
    const signature = held?.input === input ? held.signature : await phone.confirmDecision(input, phone.signal);
    if (!valid() || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) return false;
    const fresh = await reread();
    if (!fresh || !valid() || (Object.keys(fields) as (keyof VerifiedFields)[]).some(k => fresh[k] !== payload[k])) return false;
    const envelope = { protocol, version, algorithm, payload, signature };
    // Asked for in the chat: the same envelope, checked by the same server code, also closes that message.
    const updateId = chatAsk(id, owner, decision);
    // Its one answer leaves now. Only an answer about the budget leaves the message open for the next tap.
    const chatOver = () => { if (chatAsk(id, owner, decision) === updateId) endChatAsk(); };
    if (!updateId) endChatAsk();
    keep = undefined; // it leaves now
    watch?.sent(readReceipt);
    const reply = await apiFetch<Record<string, unknown>>(updateId ? "/telegram/v1/decide" : "/approvals/" + id + "/paired/decide", {
      token, signal: phone.signal, method: "POST", body: JSON.stringify({ ...(updateId && { updateId }), decision, confirmed: true, envelope }),
      cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
      headers: { ...SHOWS, "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    }).catch(e => {
      const budget = budgetKey(e);
      if (budget) keep = { input, signature };
      // Turned away for a reason that is not the signature: an earlier signature is as good as before.
      else if (e instanceof OfflineBlockedError || (e instanceof ApiError && e.status === 429)) keep = held;
      else if (updateId) chatOver();
      if (budget || turnedAway(e)) watch?.refused(budget ?? (e instanceof OfflineBlockedError ? undefined : NOT_RECORDED)); // it left, and was turned away
      throw e;
    });
    if (updateId) chatOver();
    if (!bound() || Object.keys(reply).length !== 4 || reply.success !== true ||
        reply.actionHash !== actionHash || reply.approvalId !== id || reply.decision !== decision) return false;
    opens = undefined; // decided

    const receipt = await readReceipt(owner);
    // Only a verified receipt for this decision is handed on (ONY-01 result match).
    if (receipt) onReceipt?.(receipt);
    return !!receipt;
  } catch { return false; } finally { opens?.(); }
}
