import { parseAuditReceipt } from "./auditReceipt";
import { apiFetch, isSnapshotSessionCurrent, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";

export type Choice = "APPROVED" | "REJECTED";
export type VerifiedFields = Readonly<{
  tenantId: string; userId: string; deviceId: string; keyId: string; sessionId: string;
  runId: string; approvalId: string; actionId: string; actionHash: string; nonce: string; expiresAtMs: number;
}>;

const attempts = new WeakMap<PhoneSession, Set<string>>();

// One attempt per approval in this phone session, including unknown outcomes.
// Both reads must match the original displayed snapshot and its full binding.
export async function submitReview(id: string, decision: Choice, owner: AuthSessionSnapshot,
  phone: PhoneSession, current: () => boolean, reread: () => Promise<VerifiedFields | null>,
  onReceipt?: (receipt: Readonly<{ decision: Choice; decidedAtMs: number }>) => void) {
  try {
    const handle = phone.handle();
    const { token } = owner;
    const live = () => current() && phoneMatches(phone, owner) && phone.handle() === handle;
    if (!token || !handle || handle === token || !/^[a-f0-9]{64}$/.test(handle) ||
        !/^p16_[0-9a-f-]{36}$/.test(id) || !phone.confirmDecision || !live() ||
        (decision !== "APPROVED" && decision !== "REJECTED") || process.env.EXPO_PUBLIC_MOCK === "1") return false;
    const seen = attempts.get(phone) ?? new Set<string>();
    if (seen.has(id)) return false;
    seen.add(id);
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
    const bound = () => isSnapshotSessionCurrent(owner) && phoneMatches(phone, owner) && phone.handle() === handle && owner.token === token &&
      phone.credential?.()?.deviceId === deviceId && phone.credential?.()?.keyId === keyId &&
      owner.userId === userId && owner.tenantId === tenantId && approvalId === id;
    if (!valid()) return false;
    const protocol = "braavo.signed-approval", version = 1, algorithm = "ES256";
    const input = JSON.stringify([protocol, version, algorithm, tenantId, userId, deviceId, keyId,
      sessionId, runId, approvalId, actionId, actionHash, nonce, expiresAtMs, decision]);
    const signature = await phone.confirmDecision(input, phone.signal);
    if (!valid() || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) return false;
    const fresh = await reread();
    if (!fresh || !valid() || (Object.keys(fields) as (keyof VerifiedFields)[]).some(k => fresh[k] !== payload[k])) return false;
    const envelope = { protocol, version, algorithm, payload, signature };
    const reply = await apiFetch<Record<string, unknown>>("/approvals/" + id + "/paired/decide", {
      token, signal: phone.signal, method: "POST", body: JSON.stringify({ decision, confirmed: true, envelope }),
      cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
      headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    });
    if (!bound() || Object.keys(reply).length !== 4 || reply.success !== true ||
        reply.actionHash !== actionHash || reply.approvalId !== id || reply.decision !== decision) return false;

    // Acknowledgement alone is insufficient. Read the immutable #700 projection
    // in a fresh authorized transaction. No phone secret, local cache or resume.
    const receipt = parseAuditReceipt(await apiFetch<unknown>("/approvals/paired/receipt", {
      token, signal: phone.signal, method: "POST", body: JSON.stringify({ approvalId: id }),
      cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
      headers: { "Cache-Control": "no-store" },
    }));
    const ok = bound() && receipt?.decision === decision && receipt.decidedAtMs < expiresAtMs;
    // Only a verified receipt for this decision is handed on (ONY-01 result match).
    if (ok && receipt) onReceipt?.(Object.freeze({ decision, decidedAtMs: receipt.decidedAtMs }));
    return ok;
  } catch { return false; }
}
