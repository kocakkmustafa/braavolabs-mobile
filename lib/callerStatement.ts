// EK1-06: two of the three texts the lasting installation key of this phone signs, `braavo.caller` (one request) and
// `braavo.phone-installation` (its own enrollment, which the paired key approves). The third is the agreement statement
// of a sealed relay session (relaySigner.ts). Contract: platform media/caller-identity.md. InstallationInput.swift and InstallationInput.java carry these exact patterns (tested).

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function phoneProofEnabled(): boolean {
  return process.env.EXPO_PUBLIC_PHONE_PROOF === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
}

/** Everything of a caller statement before its account: the operation. The key signs no sign-in, pairing or computer route. */
export const callerHead = /^\["braavo\.caller",1,"ES256","(?:media\.generate|(?:POST|PUT|PATCH|DELETE) (?!\/auth\/|\/device-pairing\/|\/executor\/v1\/)\/[A-Za-z0-9._~!$&()*+,;=:@%\/?-]{0,1023})$/;
/** Everything after its key: request, time, body hash. */
export const callerTail = /^"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",[1-9][0-9]{12},"[0-9a-f]{64}"\]$/;
/** The paired phone key that vouches, in the text the lasting key signs. */
export const vouchingDevice = /^"phone:([0-9a-f]{32})","key:\1",$/;
/** Installation, key, public key and time, in the text the paired key approves. */
export const approvalTail = /^"[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","04[0-9a-f]{128}",[1-9][0-9]{12}\]$/;

export const MAX_STATEMENT = 2048;
/** The window of the server. Both natives check it too, so nothing is signed for later. */
const fresh = (at: number, now: number) => at >= now - 30_000 && at <= now + 5_000;

export type Account = Readonly<{ tenantId: string; userId: string }>;
export type Installation = Account & Readonly<{ installationId: string; keyId: string }>;
export type Enrollment = Installation & Readonly<{ deviceId: string; deviceKeyId: string; publicKey: string; issuedAtMs: number }>;

export function callerInput(who: Installation, operation: string, requestId: string, issuedAtMs: number, bodyHash: string) {
  return JSON.stringify(["braavo.caller", 1, "ES256", operation, who.tenantId, who.userId, "phone", who.installationId, who.keyId,
    requestId, issuedAtMs, bodyHash]);
}

export function isCallerInput(input: string, who: Installation, now: number) {
  const middle = "," + JSON.stringify([who.tenantId, who.userId, "phone", who.installationId, who.keyId]).slice(1, -1) + ",";
  const at = input.indexOf('"' + middle);
  if (at < 0 || input.length > MAX_STATEMENT) return false;
  const tail = input.slice(at + 1 + middle.length);
  return callerHead.test(input.slice(0, at)) && callerTail.test(tail) && fresh(Number(tail.slice(39, 52)), now);
}

const enrollmentPrefix = (who: Account) =>
  JSON.stringify(["braavo.phone-installation", 1, "ES256", who.tenantId, who.userId]).slice(0, -1) + ",";

export function enrollmentInput(e: Enrollment) {
  return JSON.stringify(["braavo.phone-installation", 1, "ES256", e.tenantId, e.userId, e.deviceId, e.deviceKeyId,
    e.installationId, e.keyId, e.publicKey, e.issuedAtMs]);
}

/** The text as the lasting key signs it: its own installation, any one paired phone. */
export function isEnrollmentInput(input: string, own: Installation & { publicKey: string }, now: number) {
  const prefix = enrollmentPrefix(own);
  const key = JSON.stringify([own.installationId, own.keyId, own.publicKey]).slice(1, -1) + ",";
  const at = input.indexOf(key);
  return input.length <= MAX_STATEMENT && at > 0 && input.startsWith(prefix) && vouchingDevice.test(input.slice(prefix.length, at)) &&
    /^[1-9][0-9]{12}\]$/.test(input.slice(at + key.length)) && fresh(Number(input.slice(-14, -1)), now);
}

/** The same text as the paired key approves it: its own device, any one installation. */
export function isInstallationApproval(input: string, who: Account & { deviceId: string; keyId: string }, now: number) {
  const prefix = enrollmentPrefix(who) + JSON.stringify([who.deviceId, who.keyId]).slice(1, -1) + ",";
  return input.length <= MAX_STATEMENT && input.startsWith(prefix) && approvalTail.test(input.slice(prefix.length)) &&
    fresh(Number(input.slice(-14, -1)), now);
}

/** Keys in the order of their UTF-16 code units at every level; everything else as JSON.stringify writes it. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const row = value as Record<string, unknown>;
  return "{" + Object.keys(row).filter(k => row[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canonicalJson(row[k])).join(",") + "}";
}

export const installationSeed = (who: Account, publicKey: string) =>
  JSON.stringify(["braavo.phone-installation", 1, "id", who.tenantId, who.userId, publicKey]);

/** The first 16 bytes of the SHA-256 (hex) of the seed, as a version 8 UUID. */
export function installationUuid(hex: string) {
  const variant = "89ab"[parseInt(hex[16], 16) & 3];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
