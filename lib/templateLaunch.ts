/**
 * Template launch gate (MOB-06, BRA-442) — pure logic, shared by the workflow
 * list and the workflow detail screen.
 *
 * What the phone binds, from platform contracts merged on main:
 *  - company scope: the launch is checked against a FRESH pipeline read; the
 *    pipeline id, company id and company lifecycle must all match what the
 *    user was looking at, else the launch is blocked before any POST;
 *  - acknowledgement: the run the server returns must have a valid id, and
 *    when it carries a pipeline id or company id (`companyId`, or the server's
 *    `workspaceId`) they must match. Fields the server omits are not checked;
 *  - budget: an OPTIONAL per-launch job budget (`budget` body field, server
 *    schema JobBudgetSchema) is validated here with the same strict shape and
 *    sent only when set. Enforcement is the server's;
 *  - host: only an OBSERVED fact read back from GET /runs/:id (MOB-04
 *    executionHost via computerLocation). A workflow the server calls a
 *    computer task is started for one chosen computer instead
 *    (lib/computerTarget.ts, KOD-02, switch OFF); no other launch names one;
 *  - spend: a launch carries no spend authority. By the founder spending
 *    policy platform-key paid calls are OFF; this module does not verify
 *    that, the server does.
 *
 * The budget input is parseBudgetInput
 * (MOB-06 b); raise-or-end after a budget stop is lib/spendStop.ts.
 * See docs/template-launch.md.
 */
import type { Pipeline, Run, RunDetail } from "./api";
import { getCompanyRunBlockKey } from "./companyLifecycle";
import { computerLocation } from "./computerLocation";

export interface LaunchScope {
  pipelineId: string;
  companyId: string | undefined;
}

/** What a launch from the phone does and does not carry. Documentation as data; tests pin it. */
export const LAUNCH_AUTHORITY = Object.freeze({
  hostSelectable: "computer task only",
  spendAuthority: "none",
} as const);

/** Per-launch job budget. Mirrors the server's strict JobBudgetSchema (without warnRatio). */
export interface LaunchBudget {
  maxUsd?: number;
  maxTokens?: number;
  maxSteps?: number;
  timeoutMs?: number;
  maxRetries?: number;
}
const BUDGET_KEYS = ["maxUsd", "maxTokens", "maxSteps", "timeoutMs", "maxRetries"];

/** The validated budget to send, or undefined for none. Throws on a shape the server would reject. 0 is a real limit, never "unlimited". */
export function launchBudget(budget?: LaunchBudget | null): LaunchBudget | undefined {
  if (budget === undefined || budget === null) return undefined;
  const keys = Object.keys(budget);
  if (!keys.length || keys.some((k) => !BUDGET_KEYS.includes(k))) throw new Error("Invalid launch budget");
  const b = budget as Record<string, unknown>;
  for (const k of keys) {
    const v = b[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || (k !== "maxUsd" && !Number.isInteger(v))) {
      throw new Error("Invalid launch budget");
    }
  }
  return { ...budget };
}

export type BudgetInput = { kind: "none" } | { kind: "ok"; budget: LaunchBudget } | { kind: "invalid" };

/**
 * The launch sheet's budget text (US dollars). Empty or blank means none. Otherwise a strict decimal:
 * digits, optionally "." or "," and up to 2 decimals (so "1,000" is refused, not read as 1); Arabic-Indic digits and the Arabic decimal sign are converted, at most 7 integer digits; no sign, exponent, spaces inside,
 * hex or grouping. Anything else is "invalid" and must never start a run. "0" is a real limit, not "unlimited".
 */
export function parseBudgetInput(text: unknown): BudgetInput {
  if (text === undefined || text === null) return { kind: "none" };
  if (typeof text !== "string") return { kind: "invalid" };
  const s = text.trim()
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x6f0))
    .replace("\u066b", ".");
  if (s === "") return { kind: "none" };
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(s)) return { kind: "invalid" };
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return { kind: "invalid" };
  return { kind: "ok", budget: { maxUsd: n } };
}

const RUN_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** i18n key that blocks the launch, or null when the fresh read matches the scope and the company may run. */
export function launchBlockKey(fresh: Pipeline | null | undefined, scope: LaunchScope): string | null {
  if (!fresh || fresh.id !== scope.pipelineId || !scope.companyId || fresh.companyId !== scope.companyId) {
    return "workflowDetail.companyUnavailable";
  }
  return getCompanyRunBlockKey(fresh.company?.status);
}

/** The server's run row names the company `workspaceId`. */
function workspaceOf(run: Run | null | undefined): unknown {
  return (run as unknown as { workspaceId?: unknown } | null | undefined)?.workspaceId;
}

/** The acknowledged run id. Throws on anything that is not this pipeline's and company's run. */
export function acknowledgedRunId(run: Run | null | undefined, scope: LaunchScope): string {
  const runId = run?.id;
  if (
    typeof runId !== "string" || !RUN_ID.test(runId) ||
    (run?.pipelineId !== undefined && run.pipelineId !== scope.pipelineId) ||
    (run?.companyId !== undefined && run.companyId !== scope.companyId) ||
    (workspaceOf(run) !== undefined && workspaceOf(run) !== scope.companyId)
  ) {
    throw new Error("Invalid run acknowledgement");
  }
  return runId;
}

export type ObservedHost = "computer" | "server" | "unknown";

/** Copy key suffix of the host line. An absent or unreadable field is "unknown", never shown as success or as a place. */
export function hostLabelKey(detail: RunDetail | null | undefined, computerLive = true): ObservedHost {
  const host = detail ? observedHost(detail) : "unknown";
  // The computer reading only holds for the assignment's own ttlMs; after that it is not claimed any more.
  return host === "computer" && !computerLive ? "unknown" : host;
}

/** Where the run was observed to execute. Display only; never an address, grant or approval. */
export function observedHost(detail: RunDetail): ObservedHost {
  if (computerLocation(detail)) return "computer";
  return detail.executionHost === "server" ? "server" : "unknown";
}
