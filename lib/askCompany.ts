import { readReason } from "./refusal";
import { refusalText } from "./refusalCopy";

/**
 * MAL-08: Ask for one company, so that company's membership, team policy and spending limit bind the question.
 * Behind a build flag, OFF: with it off no company is offered or sent and Ask is the tenant-wide question it was.
 */
export function askCompanyEnabled(): boolean {
  return process.env.EXPO_PUBLIC_ASK_COMPANY === "1";
}

export interface AskCompany { id: string; name: string }
/** Why the last question was not answered: the company's limit, the person lost the company, or the server stopped tying questions to one. */
export type AskCompanyNote = "limit" | "gone" | "unsupported" | null;

/** The chosen company outlives the chat screen (another drawer page unmounts it), in memory and for one sign-in only. */
let kept: { owner: number; company: AskCompany } | null = null;
export function keepAskCompany(owner: number, company: AskCompany | null): void {
  kept = company && { owner, company };
}
export function keptAskCompany(owner: number): AskCompany | null {
  if (kept && kept.owner !== owner) kept = null;
  return kept?.company ?? null;
}

/** GET /companies: only what can be asked for. Paused companies stay: a question is not a run. */
export function askCompanies(raw: unknown): AskCompany[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(c => c && typeof c.id === "string" && c.id && typeof c.name === "string" && c.status !== "ARCHIVED")
    .map(c => ({ id: c.id, name: c.name }));
}

/** A question for a company that its rules refuse, not the connection: the text to say, or null. */
export function companyRefusalText(err: unknown, companyId: string | undefined): string | null {
  if (!companyId || !err || typeof err !== "object") return null;
  const e = err as { status?: unknown; code?: unknown; errorReason?: unknown };
  // The server says why itself (rules that could not be read, earlier work that may have cost money): lib/refusal.ts says that.
  const reason = readReason(e.errorReason);
  if (reason && (reason.params.mayHaveCost || (e.status === 403 && reason.code !== "TEAM_MODEL_DENIED"))) return null;
  // The question itself is refused with this code for one reason only: the stored limit cannot be read.
  if (e.status === 422 && e.code === "MODEL_NOT_AVAILABLE") return "agentModel.refusal.budget-unreadable";
  // A missing seat is no rule about the model: lib/refusal.ts says it.
  return e.status === 403 && e.code !== "SEAT_REQUIRED" ? "agentModel.refusal.policy" : null;
}

/** A fault of the server after the question went out: nobody knows whether a model answered and was paid, so nobody is told to just ask again. */
export function uncertainAsk(err: unknown): string | null {
  const { status } = (err && typeof err === "object" ? err : {}) as { status?: unknown };
  return typeof status === "number" && status >= 500 ? refusalText("outcomeUnknown") : null;
}

/** The company limit refused the question: 402 SPEND_STOPPED on a request that named a company, unless the server names another
 * owner of the limit, says that paid calls were stopped, or that something before it may have cost money. */
export function isCompanyLimitStop(err: unknown, companyId: string | undefined): boolean {
  if (!companyId || !err || typeof err !== "object") return false;
  const e = err as { status?: unknown; code?: unknown; errorReason?: unknown };
  const reason = readReason(e.errorReason), scope = reason?.params.scope;
  if (reason && (reason.code !== "SPEND_STOPPED" || reason.params.mayHaveCost)) return false;
  return e.status === 402 && e.code === "SPEND_STOPPED" && (scope === undefined || scope === "company");
}
