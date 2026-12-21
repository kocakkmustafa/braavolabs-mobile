// EK4-05: one-tap Watch decision on top of MOB-12 (lib/watchDecision.ts).
//
// One tap takes exactly one server grant and spends it before anything else
// happens, asks the Watch to sign that one input, relays the Watch envelope and
// counts the decision only when the server answers with the committed record
// for the same grant, approval, action, Watch key and decision. Anything
// uncertain (no signature, late answer, transport error, partial or foreign
// record) fails closed: the grant stays spent, nothing is retried, and the
// result says "unknown" so the user checks on the iPhone. A phone review,
// signature, pairing handle or receipt is never forwarded and never accepted.
//
// OFF: WATCH_ONE_TAP (lib/watchOneTapFlag.ts) and WATCH_DECISIONS are false,
// both are read on every tap, and nothing calls this. The server issuer,
// enrolled Watch key and committed record need shared schema (MOB-12 request);
// the Watch UI (native/watch-status) keeps the phone-only hint until then.
import {
  WATCH_DECISIONS,
  committedWatchDecision,
  createWatchGrantLedger,
  isPhoneProof,
  parseWatchGrant,
  watchEnvelope,
  watchInput,
  type WatchChoice,
  type WatchGrant,
} from "./watchDecision";
import { WATCH_ONE_TAP } from "./watchOneTapFlag";

export { WATCH_ONE_TAP };

// Upper bound for the server answer after the Watch signed. It is not tied to
// the grant window: the server commits only inside the window (the receipt's
// decidedAtMs is checked), and a slower answer is reported as unknown.
export const WATCH_SUBMIT_TIMEOUT_MS = 10_000;

// How long after grant expiry a hung server request still holds its approval.
export const WATCH_LOCK_GRACE_MS = 60_000;

export type WatchEnvelope = NonNullable<ReturnType<typeof watchEnvelope>>;
export type WatchGrantLedger = ReturnType<typeof createWatchGrantLedger>;

export type OneTapRefusal =
  "off" | "busy" | "phone_proof" | "bad_decision" | "bad_grant" | "already_used" | "internal";
export type OneTapUnknown =
  "no_signature" | "expired" | "submit_failed" | "timeout" | "no_match" | "internal";

// refused: nothing was spent and nothing was sent.
// unknown: the grant is spent; the decision may or may not be recorded. Never
//          shown as approved or rejected; the user checks on the iPhone.
// committed: the server's committed record matches this tap exactly.
export type OneTapResult =
  | Readonly<{ status: "refused"; reason: OneTapRefusal }>
  | Readonly<{ status: "unknown"; reason: OneTapUnknown; grantId: string; approvalId: string }>
  | Readonly<{
      status: "committed";
      grantId: string;
      approvalId: string;
      decision: WatchChoice;
      receiptId: string;
    }>;

// Use one instance (and so one ledger) per app: single use and the
// per-approval lock hold per instance. The server's single-use consume and
// one committed decision per approval stay the authority.
export type OneTapDeps = Readonly<{
  now: () => number;
  ledger: WatchGrantLedger;
  // Sends the exact signing input to the Watch; resolves with its signature.
  askWatch: (input: string, grant: WatchGrant) => Promise<unknown>;
  // Relays the Watch envelope to the server; resolves with its receipt.
  submit: (envelope: WatchEnvelope) => Promise<unknown>;
}>;

const refused = (reason: OneTapRefusal): OneTapResult =>
  Object.freeze({ status: "refused", reason });
const unknown = (reason: OneTapUnknown, grant: WatchGrant): OneTapResult =>
  Object.freeze({
    status: "unknown",
    reason,
    grantId: grant.grantId,
    approvalId: grant.approvalId,
  });

// A plain-data copy, so a getter or proxy cannot answer differently between
// the check and the use. Anything that does not survive JSON is refused.
function snapshot(value: unknown): unknown {
  try {
    // A toJSON hook would let an object serialize into something it is not.
    // (A proxy can still hide one; the copy is validated strictly anyway.)
    if (typeof value === "object" && value !== null && "toJSON" in value) return undefined;
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

const TIMEOUT = Symbol("timeout");
// Races `work` against `ms`. `settled` runs when the work itself settles, even
// after the race was lost, so a lock can outlive a timed-out request.
function within<T>(
  work: () => Promise<T>,
  ms: number,
  settled: () => void = () => {},
): Promise<T | typeof TIMEOUT> {
  if (!(ms > 0)) {
    settled();
    return Promise.resolve(TIMEOUT);
  }
  let run: Promise<T>;
  try {
    run = Promise.resolve(work());
  } catch (e) {
    run = Promise.reject(e);
  }
  run.then(settled, settled);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), ms);
  });
  return Promise.race([run, limit]).finally(() => clearTimeout(timer));
}

export function createWatchOneTap(deps: OneTapDeps) {
  let busy = false;
  // Approvals with a server request still running (also after this tap timed
  // out), so a fresh grant for the same approval cannot race an earlier
  // decision from this phone. The hold ends when the request settles, or at
  // the latest WATCH_LOCK_GRACE_MS after the grant expired (the server no
  // longer accepts that grant), so a hung request cannot block the approval
  // for good. A late Watch signature needs no hold: it is never relayed.
  const open = new Map<string, number>();
  const hold = (approvalId: string, untilMs: number) => {
    open.set(approvalId, (open.get(approvalId) ?? 0) + 1);
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      const left = (open.get(approvalId) ?? 1) - 1;
      if (left > 0) open.set(approvalId, left);
      else open.delete(approvalId);
    };
    const cap = setTimeout(release, Math.max(0, untilMs - deps.now()));
    return release;
  };

  async function run(
    rawGrant: unknown,
    decision: unknown,
    spent: (g: WatchGrant) => void,
  ): Promise<OneTapResult> {
    if (decision !== "APPROVED" && decision !== "REJECTED") return refused("bad_decision");
    const copy = snapshot(rawGrant);
    const grant = parseWatchGrant(copy, deps.now());
    if (!grant) return refused(isPhoneProof(copy) ? "phone_proof" : "bad_grant");
    const input = watchInput(grant, decision);
    if (!input) return refused("bad_grant");
    if (open.has(grant.approvalId)) return refused("busy");
    // The grant is spent here, before the Watch is asked, so a failed or
    // abandoned tap never gets a second attempt with the same grant.
    if (!deps.ledger.claim(grant.grantId)) return refused("already_used");
    spent(grant);

    const askMs = grant.expiresAtMs - deps.now();
    let signed: unknown;
    try {
      signed = await within(() => deps.askWatch(input, grant), askMs);
    } catch {
      return unknown("no_signature", grant);
    }
    if (signed === TIMEOUT) return unknown("expired", grant);
    // The signature format check (base64url, 86 characters) leaves no room
    // for phone proof, so no free-text phone check runs on it.
    const envelope = typeof signed === "string" ? watchEnvelope(grant, decision, signed) : null;
    if (!envelope) return unknown("no_signature", grant);
    if (deps.now() >= grant.expiresAtMs) return unknown("expired", grant);

    let answer: unknown;
    try {
      answer = await within(
        () => deps.submit(envelope),
        WATCH_SUBMIT_TIMEOUT_MS,
        hold(grant.approvalId, grant.expiresAtMs + WATCH_LOCK_GRACE_MS),
      );
    } catch {
      return unknown("submit_failed", grant);
    }
    if (answer === TIMEOUT) return unknown("timeout", grant);
    const receipt = snapshot(answer);
    if (isPhoneProof(receipt) || !committedWatchDecision(receipt, grant, decision))
      return unknown("no_match", grant);
    return Object.freeze({
      status: "committed",
      grantId: grant.grantId,
      approvalId: grant.approvalId,
      decision,
      receiptId: (receipt as { receiptId: string }).receiptId,
    });
  }

  return {
    // One tap, one grant. A second tap while one is in flight is refused
    // without touching its grant. Both flags are read on every tap.
    async tap(rawGrant: unknown, decision: unknown): Promise<OneTapResult> {
      if (!(WATCH_ONE_TAP && WATCH_DECISIONS)) return refused("off");
      if (busy) return refused("busy");
      busy = true;
      let claimed: WatchGrant | null = null;
      try {
        return await run(rawGrant, decision, (g) => {
          claimed = g;
        });
      } catch {
        // Unexpected throw (for example from the injected clock): fail
        // closed. Before the claim nothing was spent or sent; after it the
        // grant is spent and the outcome is unknown.
        const spent = claimed as WatchGrant | null;
        return spent ? unknown("internal", spent) : refused("internal");
      } finally {
        busy = false;
      }
    },
  };
}
