import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { remaining, verifyPreview, type Card, type Owner, type ReviewSource } from "./artifactPreview";
import { readAuditReceipt } from "./auditReceipt";
import type { ApprovalDecision } from "./approvalDecision";

type References = Omit<Parameters<typeof readAuditReceipt>[1], "decision" | "expiresAtMs">;
const version = "artifact-review.v1";
const protocol = "braavo.signed-approval";
const algorithm = "ES256";

// Only a verified origin/phone channel may issue this single-use grant.
// Its clock sample, action stamp and opaque references must be independent
// of both HTTP responses. Abort synchronously on replacement or revocation.
export type ArtifactGrant = Omit<ReviewSource, "response"> & {
  readonly phone: PhoneSession;
  readonly references: Readonly<References>;
  post(path: "/artifact-review/v1/preview" | "/artifact-review/v1/decide",
    body: unknown, signal: AbortSignal): Promise<unknown>;
};

const used = new WeakSet<ArtifactGrant>();

export async function openArtifact(grant: ArtifactGrant, card: Card, owner: () => Owner, view: AbortSignal) {
  const { phone, signal, serverNowMs, requestStarted } = grant;
  let token: Owner["token"];
  try { token = owner().token; } catch { return null; }
  const e = Object.freeze({ ...grant.expected });
  const references = { ...grant.references };
  const source = { expected: e, signal, serverNowMs, requestStarted, response: null as unknown };
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals = [view, phone.signal, signal];
  function live() {
    const session = owner();
    const key = phone.credential?.();
    return !controller.signal.aborted && signals.every(s => !s.aborted) &&
      session.token === token && phoneMatches(phone, session) && key?.deviceId === e.deviceId && key?.keyId === e.keyId &&
      remaining(source, card, session) > 0;
  }
  try {
    if (used.has(grant) || !live() || e.expiresAtMs > 8_640_000_000_000_000 ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(e.approvalId) ||
        references.sessionRef === references.phoneSessionRef ||
        ![references.actorRef, references.deviceRef, references.sessionRef, references.phoneSessionRef,
          references.tenantRef, references.runRef, references.approvalRef, references.actionRef]
          .every(ref => typeof ref === "string" && /^[a-f0-9]{32}$/.test(ref))) return null;
    signals.forEach(s => s.addEventListener("abort", stop));
    const { approvalId, tenantId, userId, deviceId, keyId, sessionId, runId, revision, digest,
      actionHash, nonce, expiresAtMs } = e;
    source.response = await grant.post("/artifact-review/v1/preview", { approvalId }, controller.signal);
    const preview = await verifyPreview(source, card, owner);
    if (!preview || !live() || used.has(grant)) return null;

    let posted = false;
    async function decide(decision: ApprovalDecision) {
      try {
        // Only the enrolled phone key's dedicated artifact signer, never a
        // caller-supplied one and never the #213 paired review operation.
        const confirm = phone.confirmArtifact;
        if ((decision !== "APPROVED" && decision !== "REJECTED") || !confirm || used.has(grant) || !live()) return null;
        // No automatic retry, including after an ambiguous transport failure.
        used.add(grant);
        const payload = { tenantId, userId, deviceId, keyId, sessionId, runId, approvalId,
          actionId: revision, actionHash, nonce, expiresAtMs, decision };
        const input = JSON.stringify([protocol, 1, algorithm, tenantId, userId, deviceId, keyId,
          sessionId, runId, approvalId, revision, actionHash, nonce, expiresAtMs, decision]);
        const signature = await confirm.call(phone, input, controller.signal);
        if (!live() || typeof signature !== "string" || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) return null;
        // The producer may have replaced or cancelled the revision during
        // confirmation. #638 rechecks the cleared draft on every preview
        // and again under the run lock on decide. Never renew the grant.
        const response = await grant.post("/artifact-review/v1/preview", { approvalId }, controller.signal);
        if (!live() || !await verifyPreview({ ...source, response }, card, owner) || !live()) return null;
        const envelope = { protocol, version: 1, algorithm, payload, signature };
        posted = true;
        const receipt = await grant.post("/artifact-review/v1/decide", {
          approvalId, confirmation: { version, complete: true, revision, digest, decision, envelope },
        }, controller.signal);
        if (!live()) return null;
        const result = readAuditReceipt(receipt, { ...references, decision, expiresAtMs });
        return result && result.decidedAtMs >= serverNowMs ? result : null;
      } catch { return null; }
    }
    return { preview, decide, live, /** The answer may have reached the server. */ posted: () => posted, canSubmit: () => !used.has(grant) && live(), signal: controller.signal };
  } catch { return null; }
  finally {
    // Keep cancellation wired for the lifetime of the view.
    function detach() { signals.forEach(s => s.removeEventListener("abort", stop)); }
    if (controller.signal.aborted) detach();
    else controller.signal.addEventListener("abort", detach);
  }
}
