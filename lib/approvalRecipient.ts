import type { AuthSessionSnapshot } from "./api";
import type { Approval } from "./inboxModel";
import { readApprovalTarget, validTarget } from "./approvalTarget";

// Supplied only by the pairing session owner. Its lifetime ends on revocation,
// expiry or replacement. Never derive a phone credential from the push or JWT.
export type PhoneSession = Readonly<{
  userId: string;
  tenantId: string;
  generation: number;
  signal: AbortSignal;
  enrolled: () => boolean;
  confirmDecision?(input: string, signal: AbortSignal): Promise<string>;
  // KOD-07: the enrolled key's dedicated artifact-review.v1 signer.
  confirmArtifact?(input: string, signal: AbortSignal): Promise<string>;
  // Its version 2: a rejection with words, signed by an operation of its own. `signsArtifactWords`: this build and key have it.
  confirmArtifactWords?(input: string, signal: AbortSignal): Promise<string>;
  signsArtifactWords?: () => boolean;
  // EKP-08: the enrolled key's dedicated signer for one ordered review.
  confirmOrdered?(input: string, signal: AbortSignal): Promise<string>;
  // AJS-08 b: the enrolled key's dedicated braavo.signed-stop v1 signer.
  confirmStop?(input: string, signal: AbortSignal): Promise<string>;
  // MOB-12: the enrolled key's dedicated braavo.watch-enrollment v1 signer (iPhone only).
  confirmWatch?(input: string, signal: AbortSignal): Promise<string>;
  // ONY-15: the enrolled key's dedicated signer for a sealed relay session.
  confirmRelay?(input: string, signal: AbortSignal): Promise<string>;
  // EK1-06: the enrolled key vouches for the lasting key of this phone.
  confirmInstallation?(input: string, title: string, signal: AbortSignal): Promise<string>;
  // The public half is there for this phone's own letters (fingerprint).
  credential?: () => Readonly<{ deviceId: string; keyId: string; publicKey?: string }> | null;
  publicKey?: () => string | null;
  active: () => boolean;
  handle: () => string | null;
}>;

export function phoneMatches(phone: PhoneSession | null, owner: AuthSessionSnapshot): phone is PhoneSession {
  return !!phone && phone.signal.aborted === false && phone.active() && phone.enrolled() === true && !!owner.token && !!owner.userId && !!owner.tenantId &&
    phone.userId === owner.userId && phone.tenantId === owner.tenantId && phone.generation === owner.generation;
}

type Recipient = { approvalId: string; runId: string; pipelineId: string; companyId: string };

function exactRecipient(raw: unknown, id: string): raw is Recipient {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== 4) return false;
  const data = raw as Record<string, unknown>;
  return data.approvalId === id && ["approvalId", "runId", "pipelineId", "companyId"].every(key =>
    Object.prototype.hasOwnProperty.call(data, key) && validTarget(data[key]));
}

function agrees(scope: Recipient, row: Approval) {
  return row.status === "PENDING" && row.id === scope.approvalId && row.runId === scope.runId &&
    row.run?.id === scope.runId && row.run.pipeline?.id === scope.pipelineId &&
    row.run.pipeline.company?.id === scope.companyId;
}

type Reads = Parameters<typeof readApprovalTarget>[2] & {
  approvalRecipient: (token: string, id: string, handle: string, signal: AbortSignal) => Promise<unknown>;
};

// The server alone proves the original recipient. Recheck after pagination
// and on explicit open, since the grant can expire during either interval.
export async function verifyRecipient(id: string, owner: AuthSessionSnapshot, api: Reads,
  phone: PhoneSession | null, current: () => boolean, row?: Approval) {
  if (!validTarget(id) || !owner.token || !phoneMatches(phone, owner) || !current()) return null;
  try {
    const handle = phone.handle();
    if (typeof handle !== "string" || !/^[a-f0-9]{64}$/.test(handle) || handle === owner.token ||
        !current() || phone.signal.aborted) return null;
    const proof = await api.approvalRecipient(owner.token, id, handle, phone.signal);
    return current() && phoneMatches(phone, owner) && phone.handle() === handle && exactRecipient(proof, id) &&
      (!row || agrees(proof, row)) ? proof : null;
  } catch {
    return null;
  }
}

export async function readRecipientTarget(id: string, owner: AuthSessionSnapshot, api: Reads,
  phone: PhoneSession | null, current: () => boolean) {
  const active = () => current() && phoneMatches(phone, owner);
  const scope = await verifyRecipient(id, owner, api, phone, active);
  if (!scope || !active()) return null;
  const row = await readApprovalTarget(id, owner, api, active, target => agrees(scope, target));
  if (!row || !agrees(scope, row) || !active()) return null;
  const confirmed = await verifyRecipient(id, owner, api, phone, active, row);
  return confirmed && active() ? row : null;
}
