/**
 * MAL-08: choosing the model and the effort of an agent, within what the server says.
 *   GET   /companies/:id/models/options     (model-options-v1; 404 while the server switch is off)
 *   PATCH /companies/:id/agents/:agentId    { model, reasoningEffort }
 * Pure: no react-native, no network. The phone only offers what the server offers; the server judges every write again.
 * An unreadable answer is refused as a whole, and an unknown reason counts as a refusal, never as permission.
 */
import { parseBudgetView, type BudgetView } from "./modelAuthority";

export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];
export const MODEL_REFUSALS = ["no-provider", "not-served", "policy", "no-price", "budget-unreadable", "budget", "effort"] as const;
export type ModelRefusal = (typeof MODEL_REFUSALS)[number] | "unknown";

export interface ModelOption { model: string; refusal: ModelRefusal | null; efforts: Effort[] }
export interface AgentModel {
  id: string;
  name: string;
  /** Null when the stored id is not one the server passes on. */
  model: string | null;
  /** What a run really uses: a model the provider does not have falls back to the tenant's own. */
  runsOn: string | null;
  effort: Effort | null;
}
export interface ModelOptionsView {
  companyId: string;
  canChange: boolean;
  budget: BudgetView;
  options: ModelOption[];
  agents: AgentModel[];
}

export class ModelOptionsProtocolError extends Error {
  constructor(what: string) { super(`Invalid model options response: ${what}`); this.name = "ModelOptionsProtocolError"; }
}

const record = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const SAFE_ID = /^[\w.:/-]{1,100}$/;
const isEffort = (v: unknown): v is Effort => (EFFORTS as readonly unknown[]).includes(v);

/** `null` stays "may be used"; a reason this build does not know is still a refusal. */
export function parseRefusal(value: unknown): ModelRefusal | null {
  if (value === null) return null;
  return (MODEL_REFUSALS as readonly unknown[]).includes(value) ? value as ModelRefusal : "unknown";
}

export function parseModelOptions(raw: unknown, companyId: string): ModelOptionsView {
  if (!record(raw) || raw.contract !== "model-options-v1" || raw.companyId !== companyId || typeof raw.canChange !== "boolean"
    || !Array.isArray(raw.options) || !Array.isArray(raw.agents)) throw new ModelOptionsProtocolError("shape");
  const budget = parseBudgetView(raw, companyId);
  const models = new Set<string>();
  const options = raw.options.map((o): ModelOption => {
    if (!record(o) || typeof o.model !== "string" || !SAFE_ID.test(o.model) || models.has(o.model)
      || !Array.isArray(o.reasoningEfforts) || !o.reasoningEfforts.every(isEffort)) throw new ModelOptionsProtocolError("option");
    models.add(o.model);
    const efforts = o.reasoningEfforts;
    return { model: o.model, refusal: parseRefusal(o.refusal), efforts: EFFORTS.filter(e => efforts.includes(e)) };
  });
  const ids = new Set<string>();
  const agents = raw.agents.map((a): AgentModel => {
    if (!record(a) || typeof a.id !== "string" || !a.id || ids.has(a.id) || typeof a.name !== "string"
      || (a.model !== null && typeof a.model !== "string") || (a.runsOn !== null && typeof a.runsOn !== "string")
      || (a.reasoningEffort !== null && !isEffort(a.reasoningEffort))) throw new ModelOptionsProtocolError("agent");
    ids.add(a.id);
    return { id: a.id, name: a.name, model: a.model, runsOn: a.runsOn, effort: a.reasoningEffort };
  });
  return { companyId, canChange: raw.canChange, budget, options, agents };
}

export interface ModelChoice { model: string; effort: Effort | null }
export interface ModelPlan { companyId: string; agentId: string; agentName: string; from: { model: string | null; effort: Effort | null }; to: ModelChoice }
export type PlanRefusal = ModelRefusal | "no-permission" | "same" | "gone";

/**
 * The words for a choice that is not open. With a limit set and no sum for the month, "budget-unreadable" means that
 * the spend is not known yet, not that the limit cannot be read.
 */
export const refusalKey = (view: Pick<ModelOptionsView, "budget">, reason: PlanRefusal): string =>
  reason === "budget-unreadable" && view.budget.limitUsd !== null && view.budget.spentUsd === null
    ? "agentModel.spendUnknown" : `agentModel.refusal.${reason}`;

/** The effort levels to offer for a draft model; none for a model the server does not offer. */
export const effortsOf = (view: ModelOptionsView, model: string | null): Effort[] =>
  view.options.find(o => o.model === model)?.efforts ?? [];

/** Another model keeps the level only when it has it; otherwise the agent goes back to the model's default. */
export const withModel = (view: ModelOptionsView, draft: { effort: Effort | null }, model: string): ModelChoice =>
  ({ model, effort: draft.effort !== null && effortsOf(view, model).includes(draft.effort) ? draft.effort : null });

export function planModelChange(view: ModelOptionsView, agentId: string, to: ModelChoice):
  { ok: true; plan: ModelPlan } | { ok: false; reason: PlanRefusal } {
  if (!view.canChange) return { ok: false, reason: "no-permission" };
  const agent = view.agents.find(a => a.id === agentId);
  if (!agent) return { ok: false, reason: "gone" };
  const sameModel = agent.model === to.model;
  if (sameModel && agent.effort === to.effort) return { ok: false, reason: "same" };
  // Back to the model's default is always possible, whatever the limit says.
  if (!(sameModel && to.effort === null)) {
    const option = view.options.find(o => o.model === to.model);
    if (!option) return { ok: false, reason: "not-served" };
    if (option.refusal !== null) return { ok: false, reason: option.refusal };
    if (to.effort !== null && !option.efforts.includes(to.effort)) return { ok: false, reason: "effort" };
  }
  return { ok: true, plan: { companyId: view.companyId, agentId, agentName: agent.name, from: { model: agent.model, effort: agent.effort }, to } };
}

/** Right before the write, against a fresh read: the agent is still as shown and the choice is still allowed. */
export function checkModelPlanFresh(plan: ModelPlan, fresh: ModelOptionsView): PlanRefusal | "changed" | null {
  const agent = fresh.agents.find(a => a.id === plan.agentId);
  if (!agent) return "gone";
  if (agent.model !== plan.from.model || agent.effort !== plan.from.effort) return "changed";
  const again = planModelChange(fresh, plan.agentId, plan.to);
  return again.ok ? null : again.reason;
}

export const agentHas = (view: ModelOptionsView, agentId: string, to: ModelChoice): boolean =>
  view.agents.some(a => a.id === agentId && a.model === to.model && a.effort === to.effort);

/** The write counts only when the server answers with exactly the approved agent, model and level. */
export function modelChangeAcknowledged(ack: unknown, plan: ModelPlan): boolean {
  return record(ack) && ack.id === plan.agentId && ack.model === plan.to.model && (ack.reasoningEffort ?? null) === plan.to.effort;
}

/** A refused write. "budget" is the one a higher limit lifts; null = no clear refusal, so decide from a fresh read. */
export function refusedWrite(err: unknown): "budget" | "no-permission" | "unavailable" | "changed" | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { status?: unknown; code?: unknown };
  if (e.status === 402 && e.code === "SPEND_STOPPED") return "budget";
  if (e.status === 409 && e.code === "AGENT_CHANGED") return "changed";
  if (e.status === 403) return "no-permission";
  if (e.status === 422 && e.code === "MODEL_NOT_AVAILABLE") return "unavailable";
  return null;
}

/** The company limit stands in the way of at least one choice: the screen offers to raise it or to pause the company. */
export const limitBlocks = (view: ModelOptionsView): boolean => view.options.some(o => o.refusal === "budget");
