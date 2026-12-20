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
 *    executionHost via computerLocation). The phone cannot choose or demand a
 *    machine: the executor contract has no HTTP route yet;
 *  - spend: a launch carries no spend authority. By the founder spending
 *    policy platform-key paid calls are OFF; this module does not verify
 *    that, the server does.
 *
 * Open: machine selection (MOB-04 b), raise-or-terminate on a stopped budget
 * (MAL-01 d), a budget input on the screens. See docs/template-launch.md.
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
  hostSelectable: false,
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

/** Where the run was observed to execute. Display only; never an address, grant or approval. */
export function observedHost(detail: RunDetail): ObservedHost {
  if (computerLocation(detail)) return "computer";
  return detail.executionHost === "server" ? "server" : "unknown";
}
