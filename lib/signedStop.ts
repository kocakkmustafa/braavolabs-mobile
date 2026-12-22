import { getRandomBytes } from "expo-crypto";
import { ApiError, apiFetch, OfflineBlockedError, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { STOP_MAX_MS, STOP_PROTOCOL, StopNotAsked, stopInput, type StopFields } from "./stopSigner";

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function signedStopEnabled(): boolean {
  return process.env.EXPO_PUBLIC_SIGNED_STOP === "1";
}

// The record of who asked for Stop. It never stops a run and says nothing about
// the run: the ordinary Stop is sent first and never waits for any of this.
//   recorded: the server returned a valid receipt for this attempt.
//   failed: nothing was signed or sent, or it was refused before the claim.
//   unknown: it was sent and the outcome cannot be read back.
export type StopRecord = "recorded" | "failed" | "unknown";

// What this phone already verified about the delivery it opened (pairedReview).
export type StopDelivery = Readonly<{
  approvalId: string; tenantId: string; userId: string; deviceId: string; keyId: string;
  sessionId: string; runId: string;
}>;

type Held = { approvalId: string; fields: StopFields | null; used: boolean };
// Per phone session and run, in memory only. It ends with the phone session.
const deliveries = new WeakMap<PhoneSession, Map<string, Held>>();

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

function post(path: "review" | "record", body: object, owner: AuthSessionSnapshot, phone: PhoneSession) {
  const handle = phone.handle();
  const { token } = owner;
  if (!token || !handle || handle === token || !/^[a-f0-9]{64}$/.test(handle)) throw new Error("Unavailable");
  return apiFetch<unknown>("/paired-stops/v1/" + path, {
    token, signal: phone.signal, method: "POST", body: JSON.stringify(body),
    cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
    headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
  });
}

// Every field the phone already knows must equal its own verified delivery.
// The relay session is the only new one; the paired review does not carry it.
function boundFields(raw: unknown, d: StopDelivery): StopFields | null {
  if (!exact(raw, "fields") || !exact(raw.fields, "tenantId userId deviceId keyId sessionId runId relaySessionId")) return null;
  const f = raw.fields;
  const same = (["tenantId", "userId", "deviceId", "keyId", "sessionId", "runId"] as const).every(k => f[k] === d[k]);
  if (!same || !Object.values(f).every(v => typeof v === "string" && id.test(v))) return null;
  return Object.freeze({ ...f }) as StopFields;
}

/** Call when the phone has opened and verified a delivery, not at Stop: a host end revokes it. */
export async function holdStop(d: StopDelivery, owner: AuthSessionSnapshot, phone: PhoneSession): Promise<void> {
  if (!signedStopEnabled() || !phone.confirmStop || !live(phone, owner, d) ||
      d.userId !== owner.userId || d.tenantId !== owner.tenantId) return;
  const runs = deliveries.get(phone) ?? new Map<string, Held>();
  deliveries.set(phone, runs);
  if (runs.has(d.runId)) return;
  const held: Held = { approvalId: d.approvalId, fields: null, used: false };
  runs.set(d.runId, held);
  try {
    const fields = boundFields(await post("review", { approvalId: d.approvalId }, owner, phone), d);
    if (fields && live(phone, owner, d)) held.fields = fields;
  } catch { /* not held; the next open may ask again */ }
  if (!held.fields) runs.delete(d.runId);
}

function recorded(raw: unknown, expiresAtMs: number) {
  if (!exact(raw, "recorded receipt") || raw.recorded !== true) return false;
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

/**
 * The one-shot signed record for this run, or null when this phone holds no
 * delivery for it. Never throws and never retries; a second call after an
 * attempt has nothing left to sign. Not being asked at all is no attempt: the
 * next Stop the person confirms may sign.
 */
export function heldStop(runId: string, owner: AuthSessionSnapshot, phone: PhoneSession | null): (() => Promise<StopRecord>) | null {
  const held = phone ? deliveries.get(phone)?.get(runId) : undefined;
  const fields = held?.fields;
  if (!signedStopEnabled() || !phone?.confirmStop || !held || !fields || held.used ||
      fields.runId !== runId || !live(phone, owner, fields)) return null;
  return async () => {
    let sent = false;
    try {
      if (held.used || !live(phone, owner, fields)) return "failed";
      held.used = true;
      const nonce = Array.from(getRandomBytes(32), b => alphabet[b & 63]).join("");
      const payload = Object.freeze({ ...fields, nonce, expiresAtMs: Date.now() + TTL_MS });
      const signature = await phone.confirmStop!(stopInput(payload), phone.signal);
      if (!/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature) || !live(phone, owner, fields) ||
          payload.expiresAtMs <= Date.now()) return "failed";
      const envelope = { protocol: STOP_PROTOCOL, version: 1, algorithm: "ES256", payload, signature };
      const reply = post("record", { approvalId: held.approvalId, confirmed: true, envelope }, owner, phone);
      sent = true;
      return recorded(await reply, payload.expiresAtMs) ? "recorded" : "unknown";
    } catch (e) {
      if (e instanceof StopNotAsked) held.used = false;
      // Refusals before the claim write nothing. 404 also answers a replay, which the HTTP
      // stack can cause by resending after a lost connection, so it proves nothing. Nor do
      // 503, a timeout, or a lost or odd reply.
      const refused = e instanceof OfflineBlockedError || (e instanceof ApiError && [400, 401, 403, 429].includes(e.status));
      return sent && !refused ? "unknown" : "failed";
    }
  };
}
