/**
 * MAL-08: what the phone may show or offer for a company's models, decided only
 * from server contracts on main (BRA-400):
 *   GET /companies/:id/models  (source platform|byok|local, access scope/mode)
 *   GET /companies/:id/summary (budget.state)
 * Spending policy (founder, 2026-12-20; platform spend-policy.md): platform keys
 * are OFF with no approval path, the customer's own key is metered against an
 * optional budget, local models have no limit. Pure: no react-native, no network.
 * Anything unreadable or unknown fails closed (not usable), never open.
 */
export type ModelSource = "platform" | "byok" | "local";
export type AccessMode = "read" | "read_write";
export type BudgetState = "none" | "ok" | "warn" | "over";
export type ModelAuthorityKey = "local" | "metered" | "platformOff" | "unverified" | "budgetReached";

export interface ModelRow {
  id: string;
  provider: string | null;
  source: ModelSource | null;
  accessMode: AccessMode | null;
  costThisMonthUsd: string | null;
  runCountThisMonth: number | null;
}
export interface ModelsOverviewView { rows: ModelRow[]; generatedAt: string }
export interface BudgetView { state: BudgetState; limitUsd: number | null; spentUsd: number | null }
export interface ModelAuthority {
  key: ModelAuthorityKey;
  /** The server would let this model run now (local always; metered while the budget is not reached). */
  usable: boolean;
  /** Selection/change is offered only when usable AND the server says read_write. The server sends null today. */
  canChange: boolean;
  /** Mirrors BudgetDecision.approval in the metadata contract: platform = none, customer budget = raise-or-terminate. */
  approval: "none" | "raise-or-terminate" | null;
}

export class ModelAuthorityProtocolError extends Error {
  constructor(what: string) { super(`Invalid model authority response: ${what}`); this.name = "ModelAuthorityProtocolError"; }
}

const record = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const SAFE_ID = /^[\w.:/-]{1,100}$/;
const SOURCES: readonly string[] = ["platform", "byok", "local"];

export function parseModelsOverview(raw: unknown): ModelsOverviewView {
  if (!record(raw) || !Array.isArray(raw.models) || typeof raw.generatedAt !== "string") throw new ModelAuthorityProtocolError("overview");
  const seen = new Set<string>();
  const rows = raw.models.map((m): ModelRow => {
    if (!record(m) || typeof m.id !== "string" || !SAFE_ID.test(m.id) || seen.has(m.id)) throw new ModelAuthorityProtocolError("model id");
    seen.add(m.id);
    const source = m.source === null || m.source === undefined ? null : m.source;
    // An unknown source (e.g. a future one) becomes unverified for that row only; it never hides the other rows.
    const known = typeof source === "string" && SOURCES.includes(source) ? source : null;
    const access = record(m.access) ? m.access : {};
    const mode = access.mode === undefined ? null : access.mode;
    if (mode !== null && mode !== "read" && mode !== "read_write") throw new ModelAuthorityProtocolError("access mode");
    const provider = typeof m.provider === "string" ? m.provider : null;
    const cost = typeof m.costThisMonthUsd === "string" && /^-?\d+(\.\d+)?$/.test(m.costThisMonthUsd) ? m.costThisMonthUsd : null;
    const runs = typeof m.runCountThisMonth === "number" && Number.isInteger(m.runCountThisMonth) && m.runCountThisMonth >= 0 ? m.runCountThisMonth : null;
    return { id: m.id, provider, source: known as ModelSource | null, accessMode: mode as AccessMode | null, costThisMonthUsd: cost, runCountThisMonth: runs };
  });
  return { rows, generatedAt: raw.generatedAt };
}

export function parseBudgetView(raw: unknown, companyId: string): BudgetView {
  if (!record(raw) || raw.companyId !== companyId || !record(raw.budget)) throw new ModelAuthorityProtocolError("summary");
  const b = raw.budget;
  if (b.state !== "none" && b.state !== "ok" && b.state !== "warn" && b.state !== "over") throw new ModelAuthorityProtocolError("budget state");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  return { state: b.state, limitUsd: num(b.limitUsd), spentUsd: num(b.spentUsd) };
}

/** `budget` null = the budget read failed: a metered model is then unverified, not allowed. */
export function resolveModelAuthority(row: ModelRow, budget: BudgetView | null): ModelAuthority {
  const make = (key: ModelAuthorityKey, usable: boolean, approval: ModelAuthority["approval"]): ModelAuthority =>
    ({ key, usable, canChange: usable && row.accessMode === "read_write", approval });
  if (row.source === "local") return make("local", true, null);
  if (row.source === "platform") return make("platformOff", false, "none");
  if (row.source === "byok") {
    if (budget === null) return make("unverified", false, null);
    // Limit 0 means paid calls are OFF on the server (never unlimited), even though the summary reports ok/none.
    if (budget.state === "over" || budget.limitUsd === 0) return make("budgetReached", false, "raise-or-terminate");
    return make("metered", true, null);
  }
  return make("unverified", false, null);
}

/** Gate for any future setter or picker: only a model the server would run, with server write access. */
export function canSelectModel(row: ModelRow | undefined, budget: BudgetView | null): boolean {
  return row !== undefined && resolveModelAuthority(row, budget).canChange;
}
