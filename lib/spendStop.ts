// MOB-06 b: what the phone offers after a run stopped on a spending limit.
// The server decides: GET /runs/:id carries `spendStop: { code: "SPEND_STOPPED", scope, raiseCompanyId } | null`
// (platform MAL-04 p, modules/spend-cap/spend-stop.md). Nothing here guesses from the run's error text; an absent,
// malformed or unknown value offers nothing. The offers only open the existing explicit flows: the raise goes to the
// company screen (LimitRaiseSection: its own review, fresh read and approval) and ending the job is the run screen's
// own confirmed Stop. No write happens here.
import { planStop } from "./limitDecision";

export type SpendScope = "tenant" | "company" | "project" | "agent" | "run" | "job";
const SCOPES: readonly string[] = ["tenant", "company", "project", "agent", "run", "job"];
const ID = /^[a-zA-Z0-9_-]{1,64}$/;

export interface SpendStopView {
  scope: SpendScope;
  /** Set only when the server names the company whose monthly limit the phone can raise. */
  raiseCompanyId: string | null;
}

export interface SpendStopOffers {
  stopped: SpendStopView | null;
  /** Company id to open for a raise; null = not offered. */
  raiseCompanyId: string | null;
  /** The run can still be ended by the ordinary Stop; false when it is already over. */
  canEnd: boolean;
}

const NONE: SpendStopOffers = { stopped: null, raiseCompanyId: null, canEnd: false };

/** The server's `spendStop` field, or null for anything that is not exactly the documented shape. */
export function readSpendStop(detail: unknown): SpendStopView | null {
  if (!detail || typeof detail !== "object") return null;
  const v = (detail as { spendStop?: unknown }).spendStop;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { code, scope, raiseCompanyId } = v as Record<string, unknown>;
  if (code !== "SPEND_STOPPED" || typeof scope !== "string" || !SCOPES.includes(scope)) return null;
  if (raiseCompanyId !== null && raiseCompanyId !== undefined && (typeof raiseCompanyId !== "string" || !ID.test(raiseCompanyId))) return null;
  return { scope: scope as SpendScope, raiseCompanyId: typeof raiseCompanyId === "string" ? raiseCompanyId : null };
}

/**
 * Offers for a run detail. A raise needs the server to name a company AND scope "company" AND the top-level companyId
 * of the same run to agree. Ending needs a still-stoppable run; the server marks a spend stop only on a FAILED run,
 * so this is normally false and the phone then says only that the limit was reached.
 */
export function spendStopOffers(detail: { id?: unknown; status?: unknown; companyId?: unknown } | null | undefined): SpendStopOffers {
  const stopped = readSpendStop(detail);
  if (!detail || !stopped) return NONE;
  const raise = stopped.scope === "company" && stopped.raiseCompanyId !== null && detail.companyId === stopped.raiseCompanyId
    ? stopped.raiseCompanyId : null;
  const canEnd = typeof detail.id === "string" && typeof detail.status === "string" && planStop({ id: detail.id, status: detail.status }) !== null;
  return { stopped, raiseCompanyId: raise, canEnd };
}
