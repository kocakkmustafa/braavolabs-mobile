/**
 * MAL-08: Ask for one company, so that company's membership, team policy and spending limit bind the question.
 * Behind a build flag, OFF: with it off no company is offered or sent and Ask is the tenant-wide question it was.
 */
export function askCompanyEnabled(): boolean {
  return process.env.EXPO_PUBLIC_ASK_COMPANY === "1";
}

export interface AskCompany { id: string; name: string }
/** Why the last question was not answered: the company's limit, or the person lost the company. */
export type AskCompanyNote = "limit" | "gone" | null;

/** GET /companies: only what can be asked for. Paused companies stay: a question is not a run. */
export function askCompanies(raw: unknown): AskCompany[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(c => c && typeof c.id === "string" && c.id && typeof c.name === "string" && c.status !== "ARCHIVED")
    .map(c => ({ id: c.id, name: c.name }));
}

/** The company limit refused the question: 402 SPEND_STOPPED on a request that named a company. */
export function isCompanyLimitStop(err: unknown, companyId: string | undefined): boolean {
  if (!companyId || !err || typeof err !== "object") return false;
  const e = err as { status?: unknown; code?: unknown };
  return e.status === 402 && e.code === "SPEND_STOPPED";
}
