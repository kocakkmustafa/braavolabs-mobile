import { apiFetch } from "./api";

// BRA-235 G16 ONY-01. A phone link for an execution grant (platform MOB-02
// #758, tool run.executor.effect.v1) is matched to three server records:
// the change (the verified review bytes and the effect they bind), the signed
// decision (AJS-08 receipt) and the result (MOB-04 settlement readback). The
// phone never infers a result from a push, an HTTP success or local state.
export const EXECUTION_TOOL = "run.executor.effect.v1";

export type BoundEffect = Readonly<{
  effectId: string; effectHash: string; assignmentId: string; computerId: string;
  runId: string; stepId: string; attemptMs: number; sessionId: string;
}>;
export type SignedDecision = Readonly<{ decision: "APPROVED" | "REJECTED"; decidedAtMs: number }>;
export type ExecutionResult =
  | "succeeded" // settled, succeeded, after an approving signed decision
  | "failed" // settled, failed, after an approving signed decision
  | "running" // dispatched, not settled: no result yet, never success
  | "abandoned" // owner gave up waiting: whether it ran stays unknown
  | "rejected" // rejected and still not settled
  | "conflict" // settled before the decision, or settled after a rejection
  | "mismatch" // the readback does not describe the effect that was signed
  | "unavailable"; // not readable now (contract off, signed out, network)

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id = /^[A-Za-z0-9_:-]{1,200}$/;
const hex64 = /^[0-9a-f]{64}$/;
const isId = (v: unknown): v is string => typeof v === "string" && id.test(v);
const isUuid = (v: unknown): v is string => typeof v === "string" && uuid.test(v);

function exact(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

// Mirrors platform executionInput (strict). The approval run that carries the
// grant is never the executing run and never a pr16_ step review run.
export function parseExecutionInput(input: unknown, bound: { actionId: string; approvalRunId: string }): BoundEffect | null {
  if (!exact(input, "effect localActionId localTaskId op relaySessionId") || input.op !== "execute" ||
      !isId(input.relaySessionId) || !isUuid(input.localTaskId) || input.localActionId !== bound.actionId ||
      !isId(input.localActionId)) return null;
  const e = input.effect;
  if (!exact(e, "assignmentId attemptMs computerId effectHash effectId runId sessionId stepId") ||
      ![e.effectId, e.assignmentId, e.computerId, e.sessionId].every(isUuid) ||
      typeof e.effectHash !== "string" || !hex64.test(e.effectHash) || !isId(e.runId) || !isId(e.stepId) ||
      typeof e.attemptMs !== "number" || !Number.isSafeInteger(e.attemptMs) || e.attemptMs <= 0 ||
      e.assignmentId !== input.localTaskId || !isId(bound.approvalRunId) ||
      bound.approvalRunId.startsWith("pr16_") || e.runId === bound.approvalRunId) return null;
  return Object.freeze({ effectId: e.effectId as string, effectHash: e.effectHash, assignmentId: e.assignmentId,
    computerId: e.computerId as string, runId: e.runId, stepId: e.stepId, attemptMs: e.attemptMs,
    sessionId: e.sessionId as string });
}

const base = "assignmentId attempt computerId dispatchedAt effectHash effectId runId sessionId status stepId";
const iso = (v: unknown) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return NaN;
  return Date.parse(v);
};

// Pure comparison of the signed effect, the signed decision and the MOB-04
// readback. Only settled + succeeded after an approval is success.
export function compareExecution(effect: BoundEffect, receipt: SignedDecision, readback: unknown): ExecutionResult {
  if (!readback || typeof readback !== "object") return "mismatch";
  const r = readback as Record<string, unknown>;
  const shape = r.status === "unknown" ? base : r.status === "abandoned" ? base + " settledAt" :
    r.status === "settled" ? base + " outcome resultHash settledAt" : null;
  if (!shape || !exact(r, shape)) return "mismatch";
  const dispatchedAt = iso(r.dispatchedAt);
  if (r.effectId !== effect.effectId || r.effectHash !== effect.effectHash || r.assignmentId !== effect.assignmentId ||
      r.computerId !== effect.computerId || r.runId !== effect.runId || r.stepId !== effect.stepId ||
      r.sessionId !== effect.sessionId || iso(r.attempt) !== effect.attemptMs || !Number.isFinite(dispatchedAt) ||
      // The grant is issued only for an already dispatched effect.
      dispatchedAt > receipt.decidedAtMs) return "mismatch";
  if (r.status === "unknown") return receipt.decision === "APPROVED" ? "running" : "rejected";
  const settledAt = iso(r.settledAt);
  if (!Number.isFinite(settledAt) || settledAt < dispatchedAt) return "mismatch";
  if (r.status === "abandoned") return receipt.decision === "APPROVED" && settledAt < receipt.decidedAtMs ? "conflict" : "abandoned";
  if ((r.outcome !== "succeeded" && r.outcome !== "failed") || typeof r.resultHash !== "string" || !hex64.test(r.resultHash)) {
    return "mismatch";
  }
  // A result that predates the decision, or follows a rejection, did not come from this decision.
  if (receipt.decision === "REJECTED" || settledAt < receipt.decidedAtMs) return "conflict";
  return r.outcome;
}

// Owner bearer read of GET /executor/v1/effects/:effectId (private, no-store).
// A 404 (contract off, other owner) or any transport error is "unavailable",
// never a result.
export async function readExecutionResult(effect: BoundEffect, receipt: SignedDecision | null,
  token: string | null, signal: AbortSignal): Promise<ExecutionResult> {
  if (!receipt || !token || !isUuid(effect.effectId) || signal.aborted || process.env.EXPO_PUBLIC_MOCK === "1") return "unavailable";
  try {
    const readback = await apiFetch<unknown>("/executor/v1/effects/" + effect.effectId, {
      token, signal, method: "GET", cache: "no-store", redirect: "error", expectedStatus: 200, skipAuthRefresh: true,
      headers: { "Cache-Control": "no-store" },
    });
    return signal.aborted ? "unavailable" : compareExecution(effect, receipt, readback);
  } catch {
    return "unavailable";
  }
}
