/**
 * Template launch gate (MOB-06, BRA-442) — pure logic, shared by the workflow
 * list and the workflow detail screen.
 *
 * What the phone can bind today, from merged platform contracts only:
 *  - company scope: the launch is checked against a FRESH pipeline read; the
 *    pipeline id, company id and company lifecycle must all match what the
 *    user was looking at, else the launch is blocked before any POST;
 *  - acknowledgement: the run the server returns must belong to the same
 *    pipeline and company, else it is an error (never a retry);
 *  - host: only an OBSERVED fact read back from GET /runs/:id (MOB-04
 *    executionHost, via computerLocation). The phone cannot choose or demand a
 *    machine: POST /pipelines/:id/run takes `input` only;
 *  - spend: a launch carries no spend authority. Platform-key paid calls are
 *    OFF (founder spending policy 2026-12-20); a customer budget is optional
 *    and is enforced by the server (MAL-01 budget contract), not by the phone.
 *
 * Open: host selection and a per-launch budget need server fields that are
 * not merged (MOB-04 executor HTTP route, MAL-01 follow-up). See
 * docs/template-launch.md.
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
  platformKeySpend: "off",
  customerBudget: "optional-server-enforced",
} as const);

const RUN_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** i18n key that blocks the launch, or null when the fresh read matches the scope and the company may run. */
export function launchBlockKey(fresh: Pipeline | null | undefined, scope: LaunchScope): string | null {
  if (!fresh || fresh.id !== scope.pipelineId || !scope.companyId || fresh.companyId !== scope.companyId) {
    return "workflowDetail.companyUnavailable";
  }
  return getCompanyRunBlockKey(fresh.company?.status);
}

/** The acknowledged run id. Throws on anything that is not this pipeline's and company's run. */
export function acknowledgedRunId(run: Run | null | undefined, scope: LaunchScope): string {
  const runId = run?.id;
  if (
    typeof runId !== "string" || !RUN_ID.test(runId) ||
    (run?.pipelineId !== undefined && run.pipelineId !== scope.pipelineId) ||
    (run?.companyId !== undefined && run.companyId !== scope.companyId)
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
