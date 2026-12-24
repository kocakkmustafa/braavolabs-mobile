import { apiFetch, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import type { ArtifactGrant } from "./artifactDecision";
import type { Card } from "./artifactPreview";

// KOD-07 (BRA-434): a plan or spec the person's own computer sent to this phone to be read and signed.
// Platform contract /artifact-review/v1 (its artifact-review.md). A decision starts nothing.

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function draftReviewEnabled(): boolean {
  return process.env.EXPO_PUBLIC_ARTIFACT_REVIEW === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
}

export type WaitingDraft = Readonly<{ grant: ArtifactGrant; card: Card }>;

const REFERENCES = ["actorRef", "deviceRef", "sessionRef", "phoneSessionRef", "tenantRef", "runRef", "approvalRef", "actionRef"] as const;
const FIELDS = ["approvalId", "runId", "sessionId", "kind", "revision", "digest", "actionHash", "nonce", "expiresAtMs", "references"];
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const only = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  isRecord(v) && Object.keys(v).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(v, k));
const strings = (v: Record<string, unknown>, keys: readonly string[]) => keys.every(k => typeof v[k] === "string" && v[k] !== "");

/**
 * The draft that waits for this phone, or null. Whose it is comes from this phone's own sign-in, session and key, never from the
 * answer; the signer compares every field again with the text it shows. `signal` ends the grant (replaced, withdrawn, screen left).
 */
export async function waitingDraft(owner: AuthSessionSnapshot, phone: PhoneSession, signal: AbortSignal): Promise<WaitingDraft | null> {
  const { token, tenantId, userId, generation } = owner;
  const handle = phone.handle();
  const key = phone.credential?.();
  if (!token || !tenantId || !userId || !phoneMatches(phone, owner) || !handle || handle === token || !key) throw new Error("Unavailable");
  const post = (path: string, body: unknown, request: AbortSignal) => apiFetch<unknown>(path, {
    token, signal: request, method: "POST", body: JSON.stringify(body), cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
    headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
  });
  const requestStarted = performance.now();
  const raw = await post("/artifact-review/v1/pending", {}, signal);
  if (!only(raw, ["serverNowMs", "review"]) || typeof raw.serverNowMs !== "number") throw new Error("Unavailable");
  const { serverNowMs, review: r } = raw;
  if (r === null) return null;
  if (!only(r, FIELDS) || !strings(r, FIELDS.slice(0, 8)) || typeof r.expiresAtMs !== "number" || (r.kind !== "PLAN" && r.kind !== "SPEC") ||
      !only(r.references, REFERENCES) || !strings(r.references, REFERENCES)) throw new Error("Unavailable");
  const { approvalId, runId, sessionId, revision, digest, actionHash, nonce } = r as Record<string, string>;
  return {
    card: { id: approvalId, type: r.kind, runId, status: "PENDING" },
    grant: {
      phone, signal, serverNowMs, requestStarted, post, references: r.references as ArtifactGrant["references"],
      expected: { tenantId, userId, generation, ...key, sessionId, runId, approvalId, kind: r.kind, revision, digest, actionHash, nonce,
        expiresAtMs: r.expiresAtMs },
    },
  };
}
