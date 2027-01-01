// MOB-12 with EK4-05: the phone's side of a Watch that decides.
//
// The Watch never talks to the server. While the approval screen with the verified review is
// open in front, the phone offers that one review to the Watch, takes one tap, gets a server
// grant for it, has the Watch sign that grant (lib/watchOneTap.ts) and relays the envelope.
// The phone's pairing handle, key and signature never travel to the Watch.
//
// OFF: WATCH_DECISIONS and WATCH_ONE_TAP are both needed, and the native target.
import { NOT_ALLOWED } from "./approvalDecisionFlow";
import { budgetKey } from "./approvalOpen";
import { ApiError, apiFetch, isSnapshotSessionCurrent, OfflineBlockedError, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import type { PostWatch, ReadReceipt } from "./pairedDecision";
import { committedWatchDecision, createWatchGrantLedger, WATCH_DECISIONS, type WatchChoice, type WatchGrant } from "./watchDecision";
import { enrollmentInput, parseEnrolled, parseWatchKey, WATCH_ENROLLMENT_ASK_MS, WATCH_VALID_SEC } from "./watchEnrollment";
import { createWatchOneTap, WATCH_ONE_TAP, type OneTapResult, type WatchEnvelope } from "./watchOneTap";

export type WatchBridge = {
  /** Starts the connection. Answers whether a Watch with our app is reachable now. */
  link(result: (ok: unknown) => void): void;
  /** One message to the Watch app in front; answers its reply, or null. */
  tell(message: string, result: (reply: unknown) => void): void;
  /** Answers once, with the next message the Watch sends by itself. A new call ends the older one with null. */
  nextTap(result: (message: unknown) => void): void;
  /** Ends the wait for a tap. */
  endTap(): void;
};

export const watchReviews = () => WATCH_DECISIONS && WATCH_ONE_TAP;

/** A review longer than this is cut for the Watch and can only be refused there. */
export const WATCH_TEXT_MAX = 2_000;
/** The Watch forgets an offer that is not repeated for 25 s. */
export const WATCH_BEAT_MS = 8_000;
const REPLY_MS = 10_000;

export type WatchLink = Readonly<{
  bridge: WatchBridge; watchDeviceId: string; watchKeyId: string; validUntilMs: number; approvals: boolean;
}>;
const links = new WeakMap<PhoneSession, WatchLink>();

/** The Watch enrolled in this phone session, while it is usable. */
export function watchLink(phone: PhoneSession): WatchLink | null {
  const link = links.get(phone);
  return watchReviews() && link && phone.active() && link.validUntilMs > Date.now() ? link : null;
}
/** The Watch app lost its key (it restarted) or did not answer: it has to be connected again. */
export const forgetWatch = (phone: PhoneSession) => { links.delete(phone); };

// One of our messages names the offer it belongs to, so that an answer or a tap of an older one counts nowhere.
let lastRound = 0;
const nextRound = () => (lastRound = Math.max(lastRound + 1, Date.now()));

function once(ms: number, signal: AbortSignal, send: (result: (value: unknown) => void) => void) {
  return new Promise<unknown>(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (value: unknown) => { clearTimeout(timer); signal.removeEventListener("abort", stop); resolve(value); };
    const stop = () => end(null);
    if (signal.aborted) return resolve(null);
    signal.addEventListener("abort", stop);
    timer = setTimeout(stop, ms);
    try { send(end); } catch { stop(); }
  });
}

const parse = (value: unknown): unknown => {
  if (typeof value !== "string" || value.length > 2048) return null;
  try { return JSON.parse(value); } catch { return null; }
};
const tell = async (bridge: WatchBridge, message: Record<string, unknown>, signal: AbortSignal, ms = REPLY_MS) =>
  parse(await once(ms, signal, done => bridge.tell(JSON.stringify(message), done)));

const post = (path: string, owner: AuthSessionSnapshot, phone: PhoneSession, handle: string, expectedStatus: number, body: unknown,
  signal = phone.signal) =>
  apiFetch<unknown>("/watch-decisions/v1/" + path, {
    token: owner.token!, signal, method: "POST", body: JSON.stringify(body), cache: "no-store", redirect: "error",
    expectedStatus, skipAuthRefresh: true, headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
  });

const handleOf = (owner: AuthSessionSnapshot, phone: PhoneSession) => {
  const handle = phone.handle();
  return owner.token && handle && /^[a-f0-9]{64}$/.test(handle) && handle !== owner.token ? handle : null;
};

/**
 * Enrols the Watch in this phone session: the Watch makes a key and signs that it holds it, this
 * phone's key signs that this Watch may decide, the server checks both. False: nothing was enrolled.
 * `visit` ends with the screen that asked: afterwards the phone's key is not asked any more.
 */
export async function connectWatch(bridge: WatchBridge, owner: AuthSessionSnapshot, phone: PhoneSession, visit: AbortSignal): Promise<boolean> {
  try {
    const handle = handleOf(owner, phone);
    const phoneKey = phone.credential?.();
    const phonePublicKey = phone.publicKey?.();
    const { tenantId, userId } = owner;
    const live = () => !visit.aborted && isSnapshotSessionCurrent(owner) && phoneMatches(phone, owner) && phone.handle() === handle &&
      phone.credential?.()?.keyId === phoneKey?.keyId;
    if (!watchReviews() || process.env.EXPO_PUBLIC_MOCK === "1" || !handle || !phoneKey || !phonePublicKey || !phone.confirmWatch ||
        !tenantId || !userId || !live()) return false;
    if (await once(REPLY_MS, visit, done => bridge.link(done)) !== true || !live()) return false;
    const expiresAtMs = Date.now() + WATCH_ENROLLMENT_ASK_MS;
    const { deviceId: phoneDeviceId, keyId: phoneKeyId } = phoneKey;
    const watch = parseWatchKey(await tell(bridge, { kind: "enroll", tenant: tenantId, user: userId, phoneDevice: phoneDeviceId,
      phoneKey: phoneKeyId, expiresAtMs }, visit, WATCH_ENROLLMENT_ASK_MS), tenantId, userId);
    if (!watch || !live()) return false;
    const { watchDeviceId, watchKeyId, publicKey, watchSignature } = watch;
    const phoneSignature = await phone.confirmWatch(enrollmentInput({ tenantId, userId, phoneDeviceId, phoneKeyId,
      watchDeviceId, watchKeyId, publicKey, validForSec: WATCH_VALID_SEC, expiresAtMs }), phone.signal);
    if (!live()) return false;
    const enrolled = parseEnrolled(await post("keys", owner, phone, handle, 201, { publicKey, phonePublicKey, watchDeviceId,
      watchKeyId, validForSec: WATCH_VALID_SEC, expiresAtMs, phoneSignature, watchSignature }), watchDeviceId, watchKeyId, Date.now());
    if (!enrolled || !live()) return false;
    links.set(phone, Object.freeze({ bridge, watchDeviceId, watchKeyId, ...enrolled }));
    return true;
  } catch { return false; }
}

/** The review as the Watch gets it. A yes there needs the whole text on the Watch. */
export function watchOffer(id: string, text: string, approvable: boolean) {
  const whole = text.length <= WATCH_TEXT_MAX;
  // Never half a surrogate pair at the cut.
  const shown = whole ? text : text.slice(0, WATCH_TEXT_MAX - 1).replace(/[\ud800-\udbff]$/, "") + "…";
  return { kind: "offer", round: nextRound(), approvalId: id, text: shown, whole, canApprove: whole && approvable };
}

/**
 * Offers one review until `stop` is called or a tap is taken. `onTap` gets a choice made for
 * exactly this approval; a yes that was not offered is never handed on. `onLost`: the Watch did not
 * answer, or it answered that it has no key any more (`keyGone`: it has to be connected again).
 * `onTap` also gets the round of the offer, which the decision's messages carry.
 */
export function offerToWatch(link: WatchLink, offer: ReturnType<typeof watchOffer>, live: () => boolean,
  onTap: (choice: WatchChoice) => void, onLost: (keyGone: boolean) => void): () => void {
  const over = new AbortController();
  let beat: ReturnType<typeof setTimeout> | undefined;
  let taken = false;
  const stop = () => {
    if (over.signal.aborted) return;
    over.abort();
    clearTimeout(beat);
    // The Watch keeps showing "sent" while its own tap is being handled; its result follows.
    if (!taken) {
      link.bridge.endTap();
      // A tap that the phone took in this very moment, but that comes too late, ends with it too: nothing was sent.
      try { link.bridge.tell(JSON.stringify({ kind: "clear", round: offer.round }), () => {}); } catch { /* the Watch forgets it by itself */ }
    }
  };
  const repeat = async () => {
    if (over.signal.aborted) return;
    const answer = live() ? await tell(link.bridge, offer, over.signal) : null;
    if (over.signal.aborted) return;
    if (!answer || (answer as { ok?: unknown }).ok !== true) { stop(); onLost(!!answer); return; }
    beat = setTimeout(() => void repeat(), WATCH_BEAT_MS);
  };
  const listen = () => {
    if (over.signal.aborted) return;
    link.bridge.nextTap(message => {
      if (over.signal.aborted || message === null) return;
      const tap = parse(message) as { kind?: unknown; round?: unknown; approvalId?: unknown; decision?: unknown } | null;
      const choice = tap?.decision;
      if (tap?.kind !== "tap" || tap.round !== offer.round || tap.approvalId !== offer.approvalId || (choice !== "REJECTED" && !(choice === "APPROVED" && offer.canApprove)) ||
          !live()) {
        // Not a choice for this offer: the Watch is told that nothing was sent, and may choose again.
        try { link.bridge.tell(JSON.stringify({ kind: "clear", round: tap?.round }), () => {}); } catch { /* as above */ }
        return listen();
      }
      taken = true;
      stop();
      onTap(choice);
    });
  };
  listen();
  void repeat();
  return stop;
}

// Answers that prove the decision was not looked at (as in pairedDecision.ts).
const turnedAway = (e: unknown) => e instanceof OfflineBlockedError ||
  (e instanceof ApiError && [400, 401, 403, 426, 429].includes(e.status));

/** The server says so only when the request was decided before this one, so nothing of this tap counts. */
const already = (e: unknown) => e instanceof ApiError && e.status === 409 && !budgetKey(e);

type Job = { ask(input: string): Promise<unknown>; submit(envelope: WatchEnvelope): Promise<unknown> };
const jobs = new Map<string, Job>();
const job = (grantId: string) => {
  const found = jobs.get(grantId);
  if (!found) throw new Error("No such tap");
  return found;
};
// One per app: the ledger and the per-approval hold live in it.
const oneTap = createWatchOneTap({
  now: Date.now,
  ledger: createWatchGrantLedger(),
  askWatch: (input, grant) => job(grant.grantId).ask(input),
  submit: envelope => job(envelope.payload.grantId).submit(envelope),
});

/**
 * One tap of the Watch, from its grant to the server's committed record. It has the shape of a
 * phone review's `decide`, so lib/approvalDecisionFlow.ts keeps its outcome like any other.
 * The end of the `visit` stops it until the decision is sent: the grant and the Watch are waited for no longer.
 */
export function watchDecide(link: WatchLink, args: {
  id: string; round: number; actionHash: string; owner: AuthSessionSnapshot; phone: PhoneSession; visit: AbortSignal;
}) {
  const { id, round, actionHash, owner, phone, visit } = args;
  return async (choice: WatchChoice, visible: () => boolean,
    onReceipt?: (receipt: Readonly<{ decision: WatchChoice; decidedAtMs: number }>) => void, watch?: PostWatch): Promise<boolean> => {
    const handle = handleOf(owner, phone);
    const live = () => visible() && watchLink(phone) === link && isSnapshotSessionCurrent(owner) && phoneMatches(phone, owner) &&
      phone.handle() === handle;
    let result: OneTapResult | null = null;
    let sent = false;
    let ended = false;
    let keyGone = false;
    let decided = false;
    let grantId: string | null = null;
    try {
      if (!handle || !live()) return false;
      const raw = await post("grants", owner, phone, handle, 201, { approvalId: id, watchKeyId: link.watchKeyId }, visit) as WatchGrant | null;
      // Only for the very action that was shown, this Watch and this account. The rest is parsed by the tap.
      if (!raw || raw.approvalId !== id || raw.actionHash !== actionHash || raw.watchKeyId !== link.watchKeyId ||
          raw.watchDeviceId !== link.watchDeviceId || raw.tenantId !== owner.tenantId || raw.userId !== owner.userId ||
          typeof raw.grantId !== "string" || !live()) return false;
      grantId = raw.grantId;
      const box: { decidedAtMs: number | null } = { decidedAtMs: null };
      const keep = (receipt: unknown) => {
        if (committedWatchDecision(receipt, raw, choice)) box.decidedAtMs = (receipt as { decidedAtMs: number }).decidedAtMs;
        return receipt;
      };
      const read: ReadReceipt = async viewer => {
        try {
          const reading = handleOf(viewer, phone);
          if (!reading || reading !== handle || !isSnapshotSessionCurrent(viewer) || !phoneMatches(phone, viewer)) return null;
          const receipt = await post("receipt", viewer, phone, reading, 200, { approvalId: id });
          return isSnapshotSessionCurrent(viewer) && phoneMatches(phone, viewer) && committedWatchDecision(receipt, raw, choice)
            ? Object.freeze({ decision: choice, decidedAtMs: (receipt as { decidedAtMs: number }).decidedAtMs }) : null;
        } catch { return null; }
      };
      jobs.set(grantId, {
        async ask(input) {
          const answer = await tell(link.bridge, { kind: "sign", round, input }, visit, raw.expiresAtMs - Date.now()) as { signature?: unknown } | null;
          keyGone = !!answer && !answer.signature;
          return answer?.signature ?? null;
        },
        async submit(envelope) {
          if (!live()) throw new Error("The screen is gone");
          sent = true;
          watch?.sent(read);
          return keep(await post("decisions", owner, phone, handle, 200, { approvalId: id, envelope }).catch(e => {
            // After the time limit the person was told "not known", and may still look it up.
            const budget = budgetKey(e); // still open, nothing recorded: the Watch says "not sent", the phone says why
            if (!ended && (budget || turnedAway(e) || already(e))) { sent = false; decided = already(e); watch?.refused(budget ?? (e instanceof OfflineBlockedError ? NOT_ALLOWED : undefined)); }
            throw e;
          }));
        },
      });
      result = await oneTap.tap(raw, choice);
      if (result.status !== "committed" || box.decidedAtMs === null) {
        // The Watch answered without a signature: its app may have restarted, and with it its key is gone.
        if (keyGone) forgetWatch(phone);
        return false;
      }
      onReceipt?.(Object.freeze({ decision: choice, decidedAtMs: box.decidedAtMs }));
      return true;
    } catch (e) { decided = !sent && already(e); return false; } finally {
      ended = true;
      if (grantId) jobs.delete(grantId);
      const status = result?.status === "committed" ? choice : decided ? "ALREADY" : sent ? "UNKNOWN" : "NOT_SENT";
      try { link.bridge.tell(JSON.stringify({ kind: "result", round, approvalId: id, status }), () => {}); } catch { /* it says "look at the iPhone" by itself */ }
    }
  };
}
