// AJS-08 b: the exact braavo.signed-stop v1 signing input (platform
// paired-audit.md, stop-authority.ts), after the enrolled tenant, user, device
// and key prefix: origin session, run, relay session, nonce, expiresAtMs.
// A different protocol name and no decision field keep it disjoint from
// braavo.signed-approval in both directions.
// PhoneKey.swift and StopInput.java carry this exact pattern (tested).
export const stopTail = /^"[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12}\]$/;
export const STOP_PROTOCOL = "braavo.signed-stop";
export const STOP_MAX_MS = 120_000;

/** The phone could not show its prompt: nothing was asked or signed, so nothing is retired. */
export class StopNotAsked extends Error {}

export type StopFields = Readonly<{
  tenantId: string; userId: string; deviceId: string; keyId: string;
  sessionId: string; runId: string; relaySessionId: string;
}>;
export type StopPayload = StopFields & Readonly<{ nonce: string; expiresAtMs: number }>;

export function stopPrefix(tenantId: string, userId: string, deviceId: string, keyId: string) {
  return JSON.stringify([STOP_PROTOCOL, 1, "ES256", tenantId, userId, deviceId, keyId]).slice(0, -1) + ",";
}

export function stopInput(s: StopPayload) {
  return JSON.stringify([STOP_PROTOCOL, 1, "ES256", s.tenantId, s.userId, s.deviceId, s.keyId,
    s.sessionId, s.runId, s.relaySessionId, s.nonce, s.expiresAtMs]);
}

// Also refuses an expired window or one longer than the contract allows.
export function isStopInput(input: string, prefix: string, nowMs: number) {
  if (input.length > 1152 || !input.startsWith(prefix) || !stopTail.test(input.slice(prefix.length))) return false;
  const expiresAtMs = Number(input.slice(-14, -1));
  return expiresAtMs > nowMs && expiresAtMs <= nowMs + STOP_MAX_MS;
}
