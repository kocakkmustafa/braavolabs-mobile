// MAL-04: separate explicit approvals for raising a company spending limit and for stopping a run,
// each with a limit/state check against a fresh server read right before it is committed.
// Pure decisions only. The server stays the authority (PATCH /companies/:id/budget needs billing:budget,
// POST /runs/:id/stop checks the run state); the phone never decides that spend is allowed.
import { parseBudgetView, type BudgetView } from "./modelAuthority";
import { isStoppableRunStatus } from "./runStatus";

/** Mirrors the platform MAX_MONTHLY_BUDGET_USD. A raise above it would be refused by the server anyway. */
export const MAX_LIMIT_USD = 1_000_000;

const cents = (n: number) => Math.round(n * 100);
const centAligned = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/**
 * The budget as the raise needs it. The server answers `spentUsd: null` for a month without a costed run: nothing is
 * spent, so the limit can be raised. Any other unreadable amount stays unreadable (fail closed).
 */
export function parseRaiseBudget(raw: unknown, companyId: string): BudgetView {
  const view = parseBudgetView(raw, companyId);
  return (raw as { budget: { spentUsd?: unknown } }).budget.spentUsd === null ? { ...view, spentUsd: 0 } : view;
}

/** "12", "12.5", "12,50" → 12.5. Anything else (signs, exponents, 3+ decimals, spaces inside) → null. */
export function parseUsdInput(text: string): number | null {
  const s = text.trim()
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[,\u066b]/, ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface RaisePlan { kind: "raise"; companyId: string; fromUsd: number; spentUsd: number; toUsd: number }
export interface StopPlan { kind: "stop"; runId: string; status: string }
export type Plan = RaisePlan | StopPlan;

export type RaiseRefusal = "unreadable" | "no-limit" | "invalid-amount" | "not-higher" | "below-spent" | "too-high";

/**
 * Limit check for a raise. The budget must be readable (fail closed). A company with no limit set has nothing to
 * raise (customer limits are optional). The new limit must be a valid cent amount, strictly above the current limit,
 * strictly above what is already spent (otherwise the raise would free nothing) and within the server maximum.
 */
export function planRaise(companyId: string, budget: BudgetView | null, requestedUsd: number | null):
  { ok: true; plan: RaisePlan } | { ok: false; reason: RaiseRefusal } {
  if (!companyId || budget === null) return { ok: false, reason: "unreadable" };
  if (budget.limitUsd === null) return { ok: false, reason: "no-limit" };
  if (budget.spentUsd === null) return { ok: false, reason: "unreadable" };
  if (requestedUsd === null || !Number.isFinite(requestedUsd) || requestedUsd <= 0 || !centAligned(requestedUsd)) return { ok: false, reason: "invalid-amount" };
  if (requestedUsd > MAX_LIMIT_USD) return { ok: false, reason: "too-high" };
  if (cents(requestedUsd) <= cents(budget.limitUsd)) return { ok: false, reason: "not-higher" };
  if (requestedUsd <= budget.spentUsd) return { ok: false, reason: "below-spent" };
  return { ok: true, plan: { kind: "raise", companyId, fromUsd: budget.limitUsd, spentUsd: budget.spentUsd, toUsd: requestedUsd } };
}

/** Stop plan for the run screen's confirm dialog (`confirmStop`): only a stoppable run has one. */
export function planStop(run: { id: string; status: string } | null): StopPlan | null {
  return run && run.id && isStoppableRunStatus(run.status) ? { kind: "stop", runId: run.id, status: run.status } : null;
}

/** What the person approved, exactly. Raise and stop never share a fingerprint, and amounts are part of it. */
export function fingerprint(plan: Plan): string {
  return plan.kind === "raise"
    ? `raise|${plan.companyId}|${cents(plan.fromUsd)}|${cents(plan.toUsd)}`
    : `stop|${plan.runId}`;
}

export interface Approval { readonly fingerprint: string; used: boolean }
export const approve = (plan: Plan): Approval => ({ fingerprint: fingerprint(plan), used: false });

/** One-shot: an approval authorizes only the identical plan, and only once. */
export function consume(approval: Approval | null, plan: Plan): boolean {
  if (!approval || approval.used || approval.fingerprint !== fingerprint(plan)) return false;
  approval.used = true;
  return true;
}

export type FreshRaiseCheck = "ok" | "unreadable" | "limit-changed" | "below-spent";
/** Re-check against a fresh read immediately before the write. Spend moves on its own; the limit must not have. */
export function checkRaiseFresh(plan: RaisePlan, fresh: BudgetView | null): FreshRaiseCheck {
  if (fresh === null || fresh.limitUsd === null || fresh.spentUsd === null) return "unreadable";
  if (cents(fresh.limitUsd) !== cents(plan.fromUsd)) return "limit-changed";
  if (plan.toUsd <= fresh.spentUsd) return "below-spent";
  return "ok";
}

/** The write counts only when the server echoes exactly the approved limit. */
export function raiseAcknowledged(ack: unknown, plan: RaisePlan): boolean {
  if (!ack || typeof ack !== "object") return false;
  const a = ack as Record<string, unknown>;
  return a.success === true && typeof a.monthlyBudgetUsd === "number" && cents(a.monthlyBudgetUsd) === cents(plan.toUsd);
}

/** The server refused the write because the limit is no longer the one the person approved against. Nothing was written. */
export function isLimitConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: unknown; code?: unknown };
  return e.status === 409 && e.code === "BUDGET_CHANGED";
}
