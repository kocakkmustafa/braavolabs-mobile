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
// OFF: WATCH_ONE_TAP is false and nothing calls this. The server issuer,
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

export const WATCH_ONE_TAP = false;

// Upper bound for the server answer after the Watch signed. The server commits
// only inside the grant window; a slower answer is reported as unknown.
export const WATCH_SUBMIT_TIMEOUT_MS = 10_000;

export type WatchEnvelope = NonNullable<ReturnType<typeof watchEnvelope>>;
export type WatchGrantLedger = ReturnType<typeof createWatchGrantLedger>;

export type OneTapRefusal =
  "off" | "busy" | "phone_proof" | "bad_decision" | "bad_grant" | "already_used";
export type OneTapUnknown = "no_signature" | "expired" | "submit_failed" | "timeout" | "no_match";

// refused: nothing was spent and nothing was sent.
// unknown: the grant is spent; the decision may or may not be recorded. Never
//          shown as approved or rejected; the user checks on the iPhone.
// committed: the server's committed record matches this tap exactly.
export type OneTapResult =
  | Readonly<{ status: "refused"; reason: OneTapRefusal }>
  | Readonly<{ status: "unknown"; reason: OneTapUnknown; grantId: string }>
  | Readonly<{
      status: "committed";
      grantId: string;
      approvalId: string;
      decision: WatchChoice;
      receiptId: string;
    }>;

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
const unknown = (reason: OneTapUnknown, grantId: string): OneTapResult =>
  Object.freeze({ status: "unknown", reason, grantId });

const TIMEOUT = Symbol("timeout");
function within<T>(work: () => Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  if (!(ms > 0)) return Promise.resolve(TIMEOUT);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), ms);
  });
  let run: Promise<T>;
  try {
    run = Promise.resolve(work());
  } catch (e) {
    run = Promise.reject(e);
  }
  return Promise.race([run, limit]).finally(() => clearTimeout(timer));
}

// `enabled` defaults to the OFF flags; tests pass true to exercise the path.
export function createWatchOneTap(deps: OneTapDeps, enabled = WATCH_ONE_TAP && WATCH_DECISIONS) {
  let busy = false;

  async function run(rawGrant: unknown, decision: unknown): Promise<OneTapResult> {
    if (decision !== "APPROVED" && decision !== "REJECTED") return refused("bad_decision");
    if (isPhoneProof(rawGrant)) return refused("phone_proof");
    const grant = parseWatchGrant(rawGrant, deps.now());
    if (!grant) return refused("bad_grant");
    const input = watchInput(grant, decision);
    if (!input) return refused("bad_grant");
    // The grant is spent here, before the Watch is asked, so a failed or
    // abandoned tap never gets a second attempt with the same grant.
    if (!deps.ledger.claim(grant.grantId)) return refused("already_used");

    let signed: unknown;
    try {
      signed = await within(() => deps.askWatch(input, grant), grant.expiresAtMs - deps.now());
    } catch {
      return unknown("no_signature", grant.grantId);
    }
    if (signed === TIMEOUT) return unknown("expired", grant.grantId);
    if (typeof signed !== "string" || isPhoneProof(signed))
      return unknown("no_signature", grant.grantId);
    const envelope = watchEnvelope(grant, decision, signed);
    if (!envelope) return unknown("no_signature", grant.grantId);
    if (deps.now() >= grant.expiresAtMs) return unknown("expired", grant.grantId);

    let receipt: unknown;
    try {
      receipt = await within(() => deps.submit(envelope), WATCH_SUBMIT_TIMEOUT_MS);
    } catch {
      return unknown("submit_failed", grant.grantId);
    }
    if (receipt === TIMEOUT) return unknown("timeout", grant.grantId);
    if (isPhoneProof(receipt) || !committedWatchDecision(receipt, grant, decision))
      return unknown("no_match", grant.grantId);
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
    // without touching its grant.
    async tap(rawGrant: unknown, decision: unknown): Promise<OneTapResult> {
      if (!enabled) return refused("off");
      if (busy) return refused("busy");
      busy = true;
      try {
        return await run(rawGrant, decision);
      } catch {
        // Unexpected throw (for example a hostile getter in the injected
        // clock): fail closed. Whether a grant was spent is not known here, so
        // nothing is reported as decided and the user checks on the iPhone.
        return Object.freeze({
          status: "unknown",
          reason: "submit_failed",
          grantId: "",
        }) as OneTapResult;
      } finally {
        busy = false;
      }
    },
  };
}
