// MOB-12: Watch decisions need their own single-use signature and a recorded
// decision. A phone review, phone signature, pairing handle or phone receipt is
// never carried to the Watch and never counts as a Watch decision.
//
// Exact signing input (native/watch-status/WatchDecision.swift carries the same
// tail pattern, tested):
//   ["braavo.watch-decision",1,"ES256",tenantId,userId,watchDeviceId,watchKeyId,
//    grantId,approvalId,actionHash,nonce,expiresAtMs,decision]
// Watch ids live in their own namespace (watch:/wkey:), disjoint from the
// phone's phone:/key: ids, and the protocol name differs from
// braavo.signed-approval, so neither signer accepts the other's input.
//
// OFF. The one caller is lib/watchLink.ts, behind this flag, WATCH_ONE_TAP and WATCH_STATUS.
export const WATCH_DECISIONS =
  process.env.EXPO_PUBLIC_WATCH_DECISIONS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

export const WATCH_PROTOCOL = "braavo.watch-decision";
export const WATCH_GRANT_MAX_MS = 120_000;

// Tenant and user ids never take a device namespace (phone:, key:, watch:, wkey:), in any case,
// as isPhoneProof below reads them. Spelled out because Swift carries the same text (tested).
export const scopeIdSource =
  "(?!([Pp][Hh][Oo][Nn][Ee]|[Kk][Ee][Yy]|[Ww][Aa][Tt][Cc][Hh]|[Ww][Kk][Ee][Yy]):)[A-Za-z0-9_:-]{1,200}";
const scopeId = new RegExp("^" + scopeIdSource + "$");
const watchDevice = /^watch:[a-f0-9]{32}$/;
const watchKey = /^wkey:[a-f0-9]{32}$/;
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const grantPattern = new RegExp("^wg1_" + uuid + "$");
const approvalPattern = new RegExp("^p16_" + uuid + "$");
const hashPattern = /^v1:[a-f0-9]{64}$/;
const noncePattern = /^[A-Za-z0-9_-]{32}$/;
const signaturePattern = /^[A-Za-z0-9_-]{85}[AQgw]$/;

export const watchTailSource =
  '"wg1_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","p16_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\\]';
const watchTail = new RegExp("^" + watchTailSource + "$");

export type WatchChoice = "APPROVED" | "REJECTED";
export type WatchGrant = Readonly<{
  grantId: string;
  approvalId: string;
  tenantId: string;
  userId: string;
  watchDeviceId: string;
  watchKeyId: string;
  actionHash: string;
  nonce: string;
  expiresAtMs: number;
}>;
const grantKeys = [
  "grantId",
  "approvalId",
  "tenantId",
  "userId",
  "watchDeviceId",
  "watchKeyId",
  "actionHash",
  "nonce",
  "expiresAtMs",
] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) => {
  // Own data properties only: no hidden, symbol or getter fields.
  const own = Reflect.ownKeys(v);
  return (
    own.length === keys.length &&
    keys.every((k) => {
      const d = Object.getOwnPropertyDescriptor(v, k);
      return !!d && d.enumerable === true && "value" in d;
    })
  );
};
const isChoice = (d: unknown): d is WatchChoice => d === "APPROVED" || d === "REJECTED";

export function watchPrefix(
  tenantId: string,
  userId: string,
  watchDeviceId: string,
  watchKeyId: string,
) {
  if (
    ![tenantId, userId].every((v) => scopeId.test(v)) ||
    !watchDevice.test(watchDeviceId) ||
    !watchKey.test(watchKeyId)
  )
    return null;
  return (
    JSON.stringify([WATCH_PROTOCOL, 1, "ES256", tenantId, userId, watchDeviceId, watchKeyId]).slice(
      0,
      -1,
    ) + ","
  );
}

export function isWatchInput(input: string, prefix: string) {
  return (
    input.length <= 1024 && input.startsWith(prefix) && watchTail.test(input.slice(prefix.length))
  );
}

// A server-issued grant for one approval, one enrolled Watch key and one
// short window. Any extra field (a phone handle, phone key, phone signature or
// review body) refuses the whole grant rather than being dropped.
export function parseWatchGrant(raw: unknown, nowMs: number): WatchGrant | null {
  if (!isRecord(raw) || !exactKeys(raw, grantKeys)) return null;
  const g = raw as Record<(typeof grantKeys)[number], unknown>;
  if (
    typeof g.grantId !== "string" ||
    !grantPattern.test(g.grantId) ||
    typeof g.approvalId !== "string" ||
    !approvalPattern.test(g.approvalId) ||
    typeof g.tenantId !== "string" ||
    typeof g.userId !== "string" ||
    typeof g.watchDeviceId !== "string" ||
    typeof g.watchKeyId !== "string" ||
    typeof g.actionHash !== "string" ||
    !hashPattern.test(g.actionHash) ||
    typeof g.nonce !== "string" ||
    !noncePattern.test(g.nonce) ||
    typeof g.expiresAtMs !== "number" ||
    !Number.isSafeInteger(g.expiresAtMs) ||
    !Number.isFinite(nowMs) ||
    g.expiresAtMs <= nowMs ||
    g.expiresAtMs > nowMs + WATCH_GRANT_MAX_MS
  )
    return null;
  if (!watchPrefix(g.tenantId, g.userId, g.watchDeviceId, g.watchKeyId)) return null;
  return Object.freeze({
    grantId: g.grantId,
    approvalId: g.approvalId,
    tenantId: g.tenantId,
    userId: g.userId,
    watchDeviceId: g.watchDeviceId,
    watchKeyId: g.watchKeyId,
    actionHash: g.actionHash,
    nonce: g.nonce,
    expiresAtMs: g.expiresAtMs,
  });
}

export function watchInput(grant: WatchGrant, decision: WatchChoice) {
  if (!isChoice(decision)) return null;
  const prefix = watchPrefix(grant.tenantId, grant.userId, grant.watchDeviceId, grant.watchKeyId);
  if (!prefix) return null;
  const input = JSON.stringify([
    WATCH_PROTOCOL,
    1,
    "ES256",
    grant.tenantId,
    grant.userId,
    grant.watchDeviceId,
    grant.watchKeyId,
    grant.grantId,
    grant.approvalId,
    grant.actionHash,
    grant.nonce,
    grant.expiresAtMs,
    decision,
  ]);
  return isWatchInput(input, prefix) ? input : null;
}

// Anything that looks like phone proof: the phone protocol, phone-namespaced
// ids, a pairing handle or a phone review envelope. Never forwarded to the
// Watch and never accepted from it.
export function isPhoneProof(value: unknown): boolean {
  let text: string;
  try {
    text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  } catch {
    return true;
  }
  return /braavo\.signed-approval|braavo\.push-destination|"phone:|"key:|pr16_|pairing[-_]?handle|phone[-_]?(signature|receipt|key)|"handle"|"confirmed"/i.test(
    text,
  );
}

// Envelope the phone relays unchanged from the Watch: exactly the named grant
// fields, the decision and the Watch signature. Only the format of the
// signature is checked here; the server verifies it against the enrolled Watch
// key and consumes the grant.
export function watchEnvelope(grant: WatchGrant, decision: WatchChoice, signature: string) {
  if (
    typeof signature !== "string" ||
    !signaturePattern.test(signature) ||
    !watchInput(grant, decision)
  )
    return null;
  const { grantId, approvalId, tenantId, userId, watchDeviceId, watchKeyId } = grant;
  const { actionHash, nonce, expiresAtMs } = grant;
  return {
    protocol: WATCH_PROTOCOL,
    version: 1,
    algorithm: "ES256",
    payload: {
      grantId,
      approvalId,
      tenantId,
      userId,
      watchDeviceId,
      watchKeyId,
      actionHash,
      nonce,
      expiresAtMs,
      decision,
    },
    signature,
  } as const;
}

// One attempt per grant on this phone, including unknown outcomes. The server
// remains the authority (single-use consume); this only stops local replays.
export function createWatchGrantLedger() {
  const used = new Set<string>();
  return {
    claim(grantId: string) {
      if (!grantPattern.test(grantId) || used.has(grantId)) return false;
      used.add(grantId);
      return true;
    },
  };
}

const receiptKeys = [
  "receiptId",
  "grantId",
  "approvalId",
  "actionHash",
  "watchKeyId",
  "decision",
  "decidedAtMs",
  "committed",
] as const;

// A Watch decision counts only with a committed server record bound to the
// same grant, approval, action, Watch key and decision, decided inside the
// grant window. An acknowledgement, a phone receipt or a partial match is not
// a decision.
export function committedWatchDecision(receipt: unknown, grant: WatchGrant, decision: WatchChoice) {
  if (!isRecord(receipt) || !exactKeys(receipt, receiptKeys) || !isChoice(decision)) return false;
  const r = receipt as Record<(typeof receiptKeys)[number], unknown>;
  return (
    r.committed === true &&
    typeof r.receiptId === "string" &&
    new RegExp("^wr1_" + uuid + "$").test(r.receiptId) &&
    r.grantId === grant.grantId &&
    r.approvalId === grant.approvalId &&
    r.actionHash === grant.actionHash &&
    r.watchKeyId === grant.watchKeyId &&
    r.decision === decision &&
    typeof r.decidedAtMs === "number" &&
    Number.isSafeInteger(r.decidedAtMs) &&
    r.decidedAtMs > 0 &&
    r.decidedAtMs < grant.expiresAtMs
  );
}
