import { getRandomBytes } from "expo-crypto";
import { ApiError, apiFetch, OfflineBlockedError, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { noteStop } from "./stopOutcome";
import { STOP_MAX_MS, STOP_PROTOCOL, StopNotAsked, stopInput, type StopFields } from "./stopSigner";

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function signedStopEnabled(): boolean {
  return process.env.EXPO_PUBLIC_SIGNED_STOP === "1";
}

// The record of who asked for Stop. It never stops a run and says nothing about
// the run: the ordinary Stop is sent first and never waits for any of this.
//   recorded: the server returned a valid receipt for this attempt.
//   failed: nothing was signed or sent, or it was refused before the claim.
//   unknown: it was sent and no receipt has been read yet. A later read may still find one.
export type StopRecord = "recorded" | "failed" | "unknown";

// What this phone already verified about the delivery it opened (pairedReview).
export type StopDelivery = Readonly<{
  approvalId: string; tenantId: string; userId: string; deviceId: string; keyId: string;
  sessionId: string; runId: string; relaySessionId: string | null; executingRunId: string | null;
}>;

type Held = { approvalId: string; fields: StopFields; opened: number };
// Per phone session, in memory only: the deliveries asked about, what is held for each run
// and the runs whose Stop was signed.
const deliveries = new WeakMap<PhoneSession, { asked: Set<string>; runs: Map<string, Held>; used: Set<string> }>();
let opened = 0;
// Reads the receipt of a sent record whose answer was lost, per run. The newest attempt only.
const lost = new Map<string, () => void>();
const REREAD_MS = [3_000, 10_000];

// Half of the allowed 120 s: the server checks both ends with its own clock, so
// this leaves room for a phone clock that is a little fast or slow.
const TTL_MS = STOP_MAX_MS / 2;
const id = /^[A-Za-z0-9_:-]{1,200}$/;
const ref = /^[0-9a-f]{32}$/;
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function exact(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

function live(phone: PhoneSession, owner: AuthSessionSnapshot, key: { deviceId: string; keyId: string }) {
  const credential = phone.credential?.();
  return phoneMatches(phone, owner) && credential?.deviceId === key.deviceId && credential.keyId === key.keyId;
}

function post(path: "review" | "record" | "receipt", body: object, owner: AuthSessionSnapshot, phone: PhoneSession) {
  const handle = phone.handle();
  const { token } = owner;
  if (!token || !handle || handle === token || !/^[a-f0-9]{64}$/.test(handle)) throw new Error("Unavailable");
  return apiFetch<unknown>("/paired-stops/v1/" + path, {
    token, signal: phone.signal, method: "POST", body: JSON.stringify(body),
    cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
    headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
  });
}

// Every field must equal the phone's own verified delivery, the relay session included.
// The run is the delivery's own or, for an execution grant, the executing run it names.
function boundFields(raw: unknown, d: StopDelivery): StopFields | null {
  if (!exact(raw, "fields") || !exact(raw.fields, "tenantId userId deviceId keyId sessionId runId relaySessionId")) return null;
  const f = raw.fields;
  const same = (["tenantId", "userId", "deviceId", "keyId", "sessionId", "relaySessionId"] as const).every(k => f[k] === d[k]) &&
    (f.runId === d.runId || (d.executingRunId !== null && f.runId === d.executingRunId));
  if (!same || !Object.values(f).every(v => typeof v === "string" && id.test(v))) return null;
  return Object.freeze({ ...f }) as StopFields;
}

/** Call when the phone has opened and verified a delivery, not at Stop: a host end revokes it. */
export async function holdStop(d: StopDelivery, owner: AuthSessionSnapshot, phone: PhoneSession): Promise<void> {
  if (!signedStopEnabled() || !phone.confirmStop || !d.relaySessionId || !live(phone, owner, d) ||
      d.userId !== owner.userId || d.tenantId !== owner.tenantId) return;
  const known = deliveries.get(phone) ?? { asked: new Set<string>(), runs: new Map<string, Held>(), used: new Set<string>() };
  deliveries.set(phone, known);
  const { asked, runs } = known;
  if (asked.has(d.approvalId)) return;
  asked.add(d.approvalId);
  const order = ++opened;
  try {
    const fields = boundFields(await post("review", { approvalId: d.approvalId }, owner, phone), d);
    if (fields && live(phone, owner, d)) {
      // The delivery opened last names the host that works now, however late an earlier answer arrives.
      if ((runs.get(fields.runId)?.opened ?? 0) < order) runs.set(fields.runId, { approvalId: d.approvalId, fields, opened: order });
      return;
    }
  } catch { /* not held; the next open may ask again */ }
  asked.delete(d.approvalId);
}

function recorded(raw: unknown, runId: string, nonce: string, expiresAtMs: number) {
  if (!exact(raw, "attempt recorded receipt") || raw.recorded !== true) return false;
  // The receipt names nothing the phone knows; the server ties it to this run and nonce.
  if (!exact(raw.attempt, "nonce runId") || raw.attempt.runId !== runId || raw.attempt.nonce !== nonce) return false;
  const r = raw.receipt;
  if (!exact(r, "protocol version receiptRef actorRef deviceRef sessionRef phoneSessionRef decision decidedAtMs scope") ||
      !exact(r.scope, "tenantRef runRef approvalRef actionRef")) return false;
  const at = r.decidedAtMs;
  return r.protocol === "braavo.stop-audit" && r.version === 1 && r.decision === "STOPPED" &&
    [r.receiptRef, r.actorRef, r.deviceRef, r.sessionRef, r.phoneSessionRef, ...Object.values(r.scope)]
      .every(v => typeof v === "string" && ref.test(v)) && r.sessionRef !== r.phoneSessionRef &&
    // The server only commits inside this attempt's window, so an older receipt is not this one.
    typeof at === "number" && Number.isSafeInteger(at) && at < expiresAtMs && at >= expiresAtMs - STOP_MAX_MS;
}

// The record is never sent twice, only its receipt is read: at once, twice more
// soon after, and when rereadStop asks. A read that finds nothing leaves "unknown",
// since the server gives one answer for every reason.
function readBack(approvalId: string, fields: StopFields, nonce: string, expiresAtMs: number,
  owner: AuthSessionSnapshot, phone: PhoneSession, found: () => void) {
  const { runId } = fields;
  let reading = false, again = false;
  const forget = () => {
    phone.signal.removeEventListener("abort", forget);
    if (lost.get(runId) === read) lost.delete(runId);
  };
  const read = async () => {
    if (lost.get(runId) !== read) return;
    if (!live(phone, owner, fields)) return forget();
    // A read asked for while one hangs is not lost: one more follows when it ends.
    if (reading) { again = true; return; }
    reading = true;
    try {
      if (recorded(await post("receipt", { approvalId, nonce }, owner, phone), runId, nonce, expiresAtMs) &&
          lost.get(runId) === read) {
        forget();
        found();
      }
    } catch { /* still unknown */ } finally { reading = false; }
    if (again) { again = false; void read(); }
  };
  lost.set(runId, read);
  phone.signal.addEventListener("abort", forget); // keeps no session longer than it lives
  void read();
  for (const ms of REREAD_MS) setTimeout(read, ms);
}

/** Call when the person looks at this run again. Does nothing unless its record is unknown. */
export function rereadStop(runId: string) {
  lost.get(runId)?.();
}

/**
 * The one-shot signed record for this run, or null when this phone holds no
 * delivery for it. Never throws and never retries; a second call after an
 * attempt has nothing left to sign. Not being asked at all is no attempt: the
 * next Stop the person confirms may sign. Every outcome goes to stopOutcome.ts,
 * whatever screen is open; `settled` hears it too, a receipt found later included.
 */
export function heldStop(runId: string, owner: AuthSessionSnapshot, phone: PhoneSession | null):
  ((settled?: (outcome: StopRecord) => void) => Promise<StopRecord>) | null {
  const known = phone ? deliveries.get(phone) : undefined;
  const held = known?.runs.get(runId);
  const fields = held?.fields;
  if (!signedStopEnabled() || !phone?.confirmStop || !known || !held || !fields || known.used.has(runId) ||
      fields.runId !== runId || !live(phone, owner, fields)) return null;
  let sent: { nonce: string; expiresAtMs: number } | undefined;
  const attempt = async (): Promise<StopRecord> => {
    try {
      if (!live(phone, owner, fields)) return "failed";
      const nonce = Array.from(getRandomBytes(32), b => alphabet[b & 63]).join("");
      const payload = Object.freeze({ ...fields, nonce, expiresAtMs: Date.now() + TTL_MS });
      const signature = await phone.confirmStop!(stopInput(payload), phone.signal);
      if (!/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature) || !live(phone, owner, fields) ||
          payload.expiresAtMs <= Date.now()) return "failed";
      const envelope = { protocol: STOP_PROTOCOL, version: 1, algorithm: "ES256", payload, signature };
      const reply = post("record", { approvalId: held.approvalId, confirmed: true, envelope }, owner, phone);
      sent = payload;
      return recorded(await reply, runId, nonce, payload.expiresAtMs) ? "recorded" : "unknown";
    } catch (e) {
      if (e instanceof StopNotAsked) known.used.delete(runId);
      // Refusals before the claim write nothing. 404 also answers a replay, which the HTTP
      // stack can cause by resending after a lost connection, so it proves nothing. Nor do
      // 503, a timeout, or a lost or odd reply.
      const refused = e instanceof OfflineBlockedError || (e instanceof ApiError && [400, 401, 403, 429].includes(e.status));
      return sent && !refused ? "unknown" : "failed";
    }
  };
  return async settled => {
    if (known.used.has(runId)) return "failed"; // An earlier attempt owns the outcome.
    known.used.add(runId);
    // An answer that came after the run worked again is about the Stop before it: nobody is told.
    const tell = (outcome: StopRecord) => { if (noteStop(owner, runId, outcome)) settled?.(outcome); };
    noteStop(owner, runId, "signing");
    const outcome = await attempt();
    tell(outcome);
    if (outcome === "unknown" && sent)
      readBack(held.approvalId, fields, sent.nonce, sent.expiresAtMs, owner, phone, () => tell("recorded"));
    return outcome;
  };
}
