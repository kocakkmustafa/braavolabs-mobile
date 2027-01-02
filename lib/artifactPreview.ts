import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { Approval } from "./inboxModel";
import { wordsVersion } from "./reviewWords";

const subjects = ["tenantId", "userId", "deviceId", "keyId", "sessionId", "runId"] as const;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === "string" && pattern.test(value);
function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

export type Card = Pick<Approval, "id" | "type" | "runId" | "status">;
export type Owner = { generation: number; tenantId: string | null; userId: string | null; token: string | null };

// Only an independently authenticated, cleared source can supply this snapshot.
// Never derive expected fields from the preview, the approval description or a link.
// Replace the snapshot and abort the prior signal on cancellation or revision change.
export type ReviewSource = Readonly<{
  response: unknown;
  expected: Readonly<Record<typeof subjects[number], string> & {
    generation: number; approvalId: string; kind: "PLAN" | "SPEC"; revision: string;
    digest: string; actionHash: string; nonce: string; expiresAtMs: number;
  }>;
  serverNowMs: number;
  requestStarted: number; // monotonic, before the trusted time sample
  signal: AbortSignal;
}>;

/** The platform's longest review (reviewTtlMs), which ends with the pairing session. */
const MAX_TTL_MS = 300_000;
export function remaining(source: ReviewSource, card: Card, owner: Owner): number {
  const { expected: e, signal, serverNowMs, requestStarted } = source;
  const elapsed = performance.now() - requestStarted;
  if (!e || !signal || signal.aborted !== false || !owner.token ||
      !Number.isSafeInteger(e.generation) || owner.generation !== e.generation ||
      owner.tenantId !== e.tenantId || owner.userId !== e.userId ||
      card.status !== "PENDING" || card.id !== e.approvalId || card.runId !== e.runId ||
      card.type !== e.kind || (e.kind !== "PLAN" && e.kind !== "SPEC") ||
      !Number.isSafeInteger(serverNowMs) || serverNowMs <= 0 || !Number.isSafeInteger(e.expiresAtMs) ||
      !Number.isFinite(requestStarted) || requestStarted < 0 || !Number.isFinite(elapsed) || elapsed < 0) return 0;
  const ttl = e.expiresAtMs - serverNowMs;
  return ttl > MAX_TTL_MS ? 0 : Math.max(0, ttl - Math.ceil(elapsed));
}

/** `asked`: this phone said that it can sign words. Only then may the answer be version 2, which offers them (`words`). */
export async function verifyPreview(source: ReviewSource, card: Card, owner: () => Owner, asked = false) {
  try {
    if (!remaining(source, card, owner())) return null;
    const { response: r, expected: e } = source;
    if (!exact(r, ["version", "complete", "kind", "revision", "digest", "text", "signing"]) ||
        (r.version !== "artifact-review.v1" && !(asked && r.version === wordsVersion)) || r.complete !== true || r.kind !== e.kind ||
        !matches(r.revision, uuid) || r.revision !== e.revision ||
        !matches(r.digest, sha) || r.digest !== e.digest) return null;
    const { text, signing: s, revision, digest } = r;
    if (typeof text !== "string" || text.length > 32768 || !text.trim() ||
        /[\uD800-\uDFFF\u0000\u202A-\u202E\u2066-\u2069]/u.test(text)) return null;
    if (!exact(s, [...subjects, "approvalId", "actionId", "actionHash", "nonce", "expiresAtMs"]) ||
        !subjects.every(k => matches(s[k], /^[A-Za-z0-9_:-]{1,200}$/) && s[k] === e[k]) ||
        !matches(s.approvalId, uuid) || s.approvalId !== e.approvalId || s.actionId !== revision ||
        !matches(s.actionHash, /^v1:[a-f0-9]{64}$/) || s.actionHash !== e.actionHash ||
        !matches(s.nonce, /^[A-Za-z0-9_-]{32}$/) || s.nonce !== e.nonce || s.expiresAtMs !== e.expiresAtMs) return null;
    const actual = await digestStringAsync(CryptoDigestAlgorithm.SHA256, text);
    if (actual !== digest || !remaining(source, card, owner())) return null;
    return { text, revision, digest, kind: e.kind, ...(r.version === wordsVersion ? { words: true } : {}) };
  } catch {
    return null;
  }
}
