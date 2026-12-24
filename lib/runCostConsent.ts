// MAL-02 (BRA-426) phone side: show the run's cost limit, take explicit approval of exactly that value, send it.
//
// Platform contract (#792): POST /pipelines/:id/cost-quote -> { quote, consentRequired }. The run request then
// carries costConsent { quoteId, upperBoundUsd } echoing the quote exactly. "verified" only when the server can
// enforce the task budget; otherwise "unverified" (reasons) or "unbounded". An unknown limit is null, never zero.
//
// Rules kept here (pure, unit-tested):
// - A malformed or inconsistent quote is refused; nothing is shown as a limit and no run starts.
// - Unknown is never rendered as an amount (never "$0"); an explicit verified 0 is a real zero limit.
// - The consent is built only from the quote the person was shown and pressed approve on, once, within a short window after it was shown.
// - The server decides. A refused start (409/400) never resends on its own: the quote is read again; if the limit moved the person is told and starts again (the new limit is shown on that next start).

export const RUN_COST_QUOTE_VERSION = "run-cost-quote.v1";
/**
 * How long one approval stays usable on the phone, counted on the phone alone: shorter than the 5 minutes the server gives
 * every quote, and a wrong phone clock cannot block an approval. The server decides about its own `validUntil`.
 */
export const APPROVAL_TTL_MS = 120_000;

export type CostStatus = "verified" | "unverified" | "unbounded";

export interface RunCostQuote {
  pipelineId: string;
  status: CostStatus;
  upperBoundUsd: string | null;
  taskBudgetUsd: string | null;
  unverifiedReasons: string[];
  quoteId: string;
}
export interface QuoteReply { quote: RunCostQuote; consentRequired: boolean }
export interface CostConsent { quoteId: string; upperBoundUsd: string | null }

const DECIMAL = /^\d{1,12}\.\d{6}$/;
const QUOTE_ID = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
/** A full ISO time with a zone as epoch ms, else null. Some engines roll "02-30" over to March; that is refused here. */
function isoTime(v: unknown): number | null {
  const m = typeof v === "string" ? ISO_TIME.exec(v) : null;
  if (!m) return null;
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (day.getUTCMonth() !== Number(m[2]) - 1 || day.getUTCDate() !== Number(m[3])) return null;
  const at = Date.parse(m[0]);
  return Number.isFinite(at) ? at : null;
}

/** Strict read of the server reply for `pipelineId`. Anything else is null (fail closed). */
export function parseQuoteReply(raw: unknown, pipelineId: string): QuoteReply | null {
  if (!isObj(raw) || typeof raw.consentRequired !== "boolean" || !isObj(raw.quote)) return null;
  const q = raw.quote;
  if (q.version !== RUN_COST_QUOTE_VERSION || q.pipelineId !== pipelineId) return null;
  if (q.status !== "verified" && q.status !== "unverified" && q.status !== "unbounded") return null;
  if (typeof q.quoteId !== "string" || !QUOTE_ID.test(q.quoteId)) return null;
  const upper = q.upperBoundUsd, budget = q.taskBudgetUsd;
  if (upper !== null && !(typeof upper === "string" && DECIMAL.test(upper))) return null;
  if (budget !== null && !(typeof budget === "string" && DECIMAL.test(budget))) return null;
  if (!Array.isArray(q.unverifiedReasons) || q.unverifiedReasons.length > 20 ||
    q.unverifiedReasons.some((r) => typeof r !== "string" || r.length === 0 || r.length > 80)) return null;
  const reasons = q.unverifiedReasons as string[];
  if (q.validUntil !== undefined && isoTime(q.validUntil) === null) return null;
  // Status and amounts must agree; a verified limit always has a value, nothing else does.
  if (q.status === "verified" && (upper === null || reasons.length !== 0 || budget !== upper)) return null;
  if (q.status !== "verified" && upper !== null) return null;
  if (q.status === "unverified" && (budget === null || reasons.length === 0)) return null;
  if (q.status === "unbounded" && (budget !== null || reasons.length !== 0)) return null;
  return {
    consentRequired: raw.consentRequired,
    quote: { pipelineId, status: q.status, upperBoundUsd: upper as string | null, taskBudgetUsd: budget as string | null,
      unverifiedReasons: [...reasons], quoteId: q.quoteId },
  };
}

/** "12.500000" -> "$12.50"; keeps every significant decimal ("0.001500" -> "$0.0015"). Strings only: no float. */
export function formatUsd(decimal: string): string {
  if (!DECIMAL.test(decimal)) throw new Error("Invalid amount");
  const [whole, frac] = decimal.split(".");
  let f = frac.replace(/0+$/, "");
  if (f.length < 2) f = f.padEnd(2, "0");
  return `$${whole}.${f}`;
}

export interface Offer {
  quote: RunCostQuote;
  /** The upper limit shown on the main line: only a verified limit; null = "unknown". Never 0 for unknown. */
  amount: string | null;
  /** An unverified task budget, shown apart as "not verified". Never the approved limit. */
  budget: string | null;
  /** When the offer was put in front of the person; the approval window runs from here. */
  shownAt: number;
  /** True only for a verified upper limit. */
  verified: boolean;
  reasons: string[];
}

export function buildOffer(quote: RunCostQuote, shownAt: number): Offer {
  const verified = quote.status === "verified";
  const amount = verified ? formatUsd(quote.upperBoundUsd as string) : null;
  const budget = !verified && quote.taskBudgetUsd !== null ? formatUsd(quote.taskBudgetUsd) : null;
  return { quote, amount, budget, shownAt, verified, reasons: [...quote.unverifiedReasons] };
}

export interface Approval { consent: CostConsent; pipelineId: string; quoteId: string; at: number }

/** The one place a consent is made: from the shown offer, by the person's explicit press. */
export function approveOffer(offer: Offer): Approval {
  return {
    consent: { quoteId: offer.quote.quoteId, upperBoundUsd: offer.quote.upperBoundUsd },
    pipelineId: offer.quote.pipelineId, quoteId: offer.quote.quoteId, at: offer.shownAt,
  };
}

export type ApprovalCheck = "ok" | "expired" | "mismatch";
/** Right before sending: the approval is for this pipeline, fresh (counted from when the offer was shown), and still equals the offer shown. */
export function checkApproval(a: Approval, offer: Offer, pipelineId: string, now: number): ApprovalCheck {
  if (a.pipelineId !== pipelineId || a.quoteId !== offer.quote.quoteId || a.pipelineId !== offer.quote.pipelineId ||
    a.consent.quoteId !== offer.quote.quoteId || a.consent.upperBoundUsd !== offer.quote.upperBoundUsd) return "mismatch";
  if (!(now >= a.at) || now - a.at > APPROVAL_TTL_MS) return "expired";
  return "ok";
}

/** After a refused start: did the limit really change (show again) or is it another refusal (keep the usual text)? */
export function limitChanged(shown: RunCostQuote, fresh: RunCostQuote | null): "changed" | "same" | "unreadable" {
  if (fresh === null) return "unreadable";
  return fresh.quoteId === shown.quoteId && fresh.upperBoundUsd === shown.upperBoundUsd ? "same" : "changed";
}

/** The approval recorded with a run. `amount` null = approved without a verified limit, never an amount or zero. */
export interface RunApproval { amount: string | null; at: number }
/** Strict read of `costConsent` on GET /runs/:id. Absent, null or malformed is null: nothing is claimed then. */
export function readRunApproval(raw: unknown): RunApproval | null {
  if (!isObj(raw)) return null;
  const at = isoTime(raw.consentedAt);
  if (at === null) return null;
  if (raw.status === "unverified" || raw.status === "unbounded") return { amount: null, at };
  if (raw.status !== "verified" || typeof raw.upperBoundUsd !== "string" || !DECIMAL.test(raw.upperBoundUsd)) return null;
  return { amount: formatUsd(raw.upperBoundUsd), at };
}

/** Starts `run.error`, and stands in a refused retry, when a run's approved limit is no longer enforced. */
export const isLimitLost = (text: unknown): boolean => typeof text === "string" && text.includes("cost-limit-not-enforced");

export type ReasonKey = "spend-cap-off" | "google" | "deepseek" | "custom" | "local" | "proxy" | "unknownProvider" | "other";
const REASONS: Record<string, ReasonKey> = {
  "spend-cap-off": "spend-cap-off",
  "provider-google-price-unconfirmed": "google",
  "provider-deepseek-output-may-exceed-max-tokens": "deepseek",
  "provider-custom-endpoint-unmetered": "custom",
  "provider-local-remote-base-url": "local",
  "provider-proxy-base-url": "proxy",
  "provider-unknown": "unknownProvider",
};
/** Unknown reason codes are kept as "other", never dropped. */
export function reasonKey(code: string): ReasonKey {
  return Object.hasOwn(REASONS, code) ? REASONS[code] : "other";
}
