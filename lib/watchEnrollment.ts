// MOB-12: how a Watch key becomes a key that may decide. Two signatures over the same facts,
// made at most two minutes before the server reads them (platform device-pairing/watch-enrollment.ts):
//
//   the phone's enrolled key, with its biometric prompt (PhoneKey.swift signWatch)
//   ["braavo.watch-enrollment",1,"ES256",tenantId,userId,phoneDeviceId,phoneKeyId,
//    watchDeviceId,watchKeyId,watchPublicKey,validForSec,expiresAtMs]
//
//   the Watch key itself (WatchDecision.swift possession; it builds this text on its own)
//   ["braavo.watch-possession",1,"ES256",tenantId,userId,phoneDeviceId,phoneKeyId,
//    watchDeviceId,watchKeyId,watchPublicKey,expiresAtMs]
import { watchPrefix } from "./watchDecision";

export const ENROLLMENT_PROTOCOL = "braavo.watch-enrollment";
export const POSSESSION_PROTOCOL = "braavo.watch-possession";
export const WATCH_ENROLLMENT_MS = 120_000;
/** Asked for: shorter than the server's limit, so a phone clock that runs ahead is not refused. */
export const WATCH_ENROLLMENT_ASK_MS = 90_000;
/** The server's shortest. A phone session lasts five minutes and the Watch keeps its key only while its app runs. */
export const WATCH_VALID_SEC = 3_600;

export type WatchEnrollment = Readonly<{
  tenantId: string; userId: string; phoneDeviceId: string; phoneKeyId: string;
  watchDeviceId: string; watchKeyId: string; publicKey: string; validForSec: number; expiresAtMs: number;
}>;

// After the prefix with account and phone. PhoneKey.swift carries this exact pattern (tested).
export const enrollmentTailSource =
  '"watch:[a-f0-9]{32}","wkey:[a-f0-9]{32}","04[0-9a-f]{128}",[1-9][0-9]{3,6},[1-9][0-9]{12}\\]';
const enrollmentTail = new RegExp("^" + enrollmentTailSource + "$");

export function enrollmentPrefix(tenantId: string, userId: string, phoneDeviceId: string, phoneKeyId: string) {
  return JSON.stringify([ENROLLMENT_PROTOCOL, 1, "ES256", tenantId, userId, phoneDeviceId, phoneKeyId]).slice(0, -1) + ",";
}

export const enrollmentInput = (e: WatchEnrollment) => JSON.stringify([ENROLLMENT_PROTOCOL, 1, "ES256",
  e.tenantId, e.userId, e.phoneDeviceId, e.phoneKeyId, e.watchDeviceId, e.watchKeyId, e.publicKey, e.validForSec, e.expiresAtMs]);

export const possessionInput = (e: WatchEnrollment) => JSON.stringify([POSSESSION_PROTOCOL, 1, "ES256",
  e.tenantId, e.userId, e.phoneDeviceId, e.phoneKeyId, e.watchDeviceId, e.watchKeyId, e.publicKey, e.expiresAtMs]);

export function isEnrollmentInput(input: string, prefix: string, nowMs: number) {
  if (input.length > 1152 || !input.startsWith(prefix) || !enrollmentTail.test(input.slice(prefix.length))) return false;
  const expiresAtMs = Number(input.slice(-14, -1));
  return expiresAtMs > nowMs && expiresAtMs <= nowMs + WATCH_ENROLLMENT_MS;
}

const record = (value: unknown, keys: string): value is Record<string, unknown> => {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === expected.length &&
    expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
};

/** What the Watch answered when asked for a key: ids in its own namespace, a public key, its signature. */
export function parseWatchKey(value: unknown, tenantId: string, userId: string) {
  if (!record(value, "device key publicKey signature")) return null;
  const { device, key, publicKey, signature } = value;
  if (typeof device !== "string" || typeof key !== "string" || !watchPrefix(tenantId, userId, device, key) ||
      typeof publicKey !== "string" || !/^04[0-9a-f]{128}$/.test(publicKey) ||
      typeof signature !== "string" || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) return null;
  return Object.freeze({ watchDeviceId: device, watchKeyId: key, publicKey, watchSignature: signature });
}

/** The server's answer to an enrolment: this very key, and whether a Watch may also approve. */
export function parseEnrolled(value: unknown, watchDeviceId: string, watchKeyId: string, nowMs: number) {
  return record(value, "watchDeviceId watchKeyId validUntilMs approvals") && value.watchDeviceId === watchDeviceId &&
    value.watchKeyId === watchKeyId && typeof value.approvals === "boolean" && Number.isSafeInteger(value.validUntilMs) &&
    (value.validUntilMs as number) > nowMs
    ? { validUntilMs: value.validUntilMs as number, approvals: value.approvals } : null;
}
