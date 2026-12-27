import { exactCurrency, plainNumber } from "./format";
import { refusalText as say, type RefusalCopyKey } from "./refusalCopy";
import { isLimitLost } from "./runCostConsent";
import { runCostCopy } from "./runCostConsentCopy";

/** What the server says beside a refusal text (`errorReason`, platform `modules/spend-cap/refusal-reason.ts`): a code and the values its sentence needs. */
export type ErrorReason = { code: string; params: Record<string, string | number> };

/** A sentence and, small beside it, the server's own text where the sentence alone would hide something. */
export type Said = { said: string; detail: string | null };

/** null: an older server that sends no such field, or a text the server itself does not know. */
export function readReason(value: unknown): ErrorReason | null {
  if (!value || typeof value !== "object" || typeof (value as ErrorReason).code !== "string") return null;
  const { code, params } = value as { code: string; params?: unknown };
  const known = params && typeof params === "object" && !Array.isArray(params) ? Object.entries(params).filter(([, v]) => typeof v === "string" || typeof v === "number") : [];
  return { code, params: Object.fromEntries(known) as ErrorReason["params"] };
}

type Sentence = { key: RefusalCopyKey; money?: readonly string[]; count?: readonly string[]; name?: readonly string[]; detail?: true };

/** Code → sentence, the same table as in the web. `detail`: the sentence is said of several reasons, so the server's text stands beside it. */
const SENTENCES: Readonly<Record<string, Sentence>> = {
  RUN_LIMIT_TOO_SMALL: { key: "limitTooSmall", money: ["limitUsd", "callUsd", "leftUsd", "neededUsd"] },
  MONTH_LIMIT_REACHED: { key: "monthLimit" },
  RUN_BUDGET_NO_ROOM: { key: "monthLimit" },
  JOB_BUDGET_EXHAUSTED: { key: "budgetUsed", detail: true },
  // An older server also says it after an action that ran and was paid: only its text tells.
  RUN_BUDGET_EXHAUSTED: { key: "budgetUsed", detail: true },
  ACTION_OVER_BUDGET: { key: "budgetUsed", detail: true },
  RUN_COST_SHARE: { key: "costShare", money: ["costUsd", "budgetUsd"], count: ["percent"] },
  CONNECTOR_CAP_REACHED: { key: "connectorCap", detail: true },
  BUDGET_INVALID: { key: "budgetInvalid", detail: true },
  CONNECTOR_CAP_GONE: { key: "connectorGone" },
  // The work ran, or a part of it: never "start again".
  JOB_BUDGET_OVER_AFTER_WORK: { key: "afterWork", detail: true },
  RUN_BUDGET_EXHAUSTED_AFTER_ACTION: { key: "afterAction", detail: true },
  STOPPED_AFTER_WORK: { key: "stoppedAfterWork", detail: true },
  HANDOFF_INCOMPLETE: { key: "handoff", detail: true },
  SPEND_BUDGET_UNREADABLE: { key: "unreadable" },
  RUN_BUDGET_UNREADABLE: { key: "unreadable" },
  STOP_UNREADABLE: { key: "unreadable" },
  SPEND_UNAVAILABLE: { key: "unreadable" },
  OWN_KEY_NEEDED: { key: "key" },
  MEMBER_KEY_NEEDED: { key: "memberKey" },
  SPEND_PRICE_UNKNOWN: { key: "price" },
  // An older server also says it when the rules could not be read.
  TEAM_MODEL_DENIED: { key: "team", detail: true },
  TEAM_RULES_UNREADABLE: { key: "teamUnread" },
  SPEND_COMPANY_NEEDED: { key: "company" },
  SPEND_COMPANY_INACTIVE: { key: "company" },
  SPEND_COST_WAITING: { key: "costWaiting" },
  SPEND_HALTED: { key: "halted" },
  SCOPE_STOPPED: { key: "globalStop" },
  AGENT_LOCKED: { key: "agentLocked", name: ["agent"] },
  STOPPED_BY_SUPPORT: { key: "support" },
  STEP_FAILURES: { key: "failures", count: ["count"] },
  RUN_TIMED_OUT: { key: "timedOut", detail: true },
  RUN_STOPPED: { key: "stopped" },
  RUN_CHANGED: { key: "changed" },
  STEP_ATTEMPT_SUPERSEDED: { key: "changed" },
  // Said of this one call; an earlier call of the same run may have cost money.
  ACTION_NOT_RUN: { key: "actionNotRun", detail: true },
  CALL_NOT_SENT: { key: "callNotSent", detail: true },
  VOICE_AGENT_DISABLED: { key: "callNotPlaced", detail: true },
  VOICE_AGENT_INACTIVE: { key: "callNotPlaced", detail: true },
  VOICE_CALL_LIMIT: { key: "callNotPlaced", detail: true },
  VOICE_QUOTA_UNREADABLE: { key: "callNotPlaced", detail: true },
  OUTSIDE_CALL_WINDOW: { key: "callNotPlaced", detail: true },
  // It may have been paid.
  SPEND_OUTCOME_UNKNOWN: { key: "outcomeUnknown", detail: true },
  RUN_LOOP_LIMIT: { key: "loopLimitReached" },
};

/** Sentences that say of themselves that money may have been spent. */
const SAYS_COST: ReadonlySet<RefusalCopyKey> = new Set<RefusalCopyKey>(["budgetInvalid", "companyPaid", "budgetUsed", "jobLimit", "unreadable", "afterWork", "afterAction", "stoppedAfterWork", "outcomeUnknown", "costShare", "loopLimitReached"]);

const join = (first: string, then: string): string => `${first}${first.endsWith("。") ? "" : " "}${then}`;
/** Something was sent or paid before this refusal: said behind any sentence that does not say it itself. */
const withCost = (said: string, params: ErrorReason["params"]): string => params.mayHaveCost ? join(said, say("paidBefore")) : said;
/** Above a text of the server that has no sentence here. */
const generalWords = (reason: ErrorReason | null): string => reason?.params.mayHaveCost ? join(say("paidBefore"), say("general")) : say("general");

/** A job stops at its money, or at its time, steps, tokens or retries: only the first is "raise the budget". */
const sentenceOf = ({ code, params }: ErrorReason): Sentence | undefined =>
  code === "JOB_BUDGET_EXHAUSTED" && params.limit !== "usd" ? { key: "jobLimit", detail: true } : Object.hasOwn(SENTENCES, code) ? SENTENCES[code] : undefined;

const SCOPES = ["tenant", "company", "project", "agent", "run", "job"] as const;
/** The sentence and whose limit it is, when the server says that. */
function withScope(said: string, params: ErrorReason["params"]): string {
  const scope = SCOPES.find(s => s === params.scope);
  return scope ? join(said, say(`limitOf.${scope}`)) : said;
}

/** The sentence of a code in the language of the app; null when there is none or a value it needs is missing. */
export function refusalSentence(reason: ErrorReason, ofRun = false): string | null {
  if (reason.code === "cost-limit-not-enforced") return runCostCopy("limitLost");
  if (reason.code === "SPEND_STOPPED") return withCost(withScope(say(ofRun ? "limitReached" : "stepLimitReached"), reason.params), reason.params);
  const sentence = sentenceOf(reason);
  if (!sentence) return null;
  const { money = [], count = [], name = [] } = sentence;
  // The warning stands before the invitation to try again.
  const key = sentence.key === "company" && reason.params.mayHaveCost ? "companyPaid" : sentence.key;
  const values: Record<string, string> = {};
  for (const field of [...money, ...count, ...name]) {
    const value = reason.params[field];
    if (name.includes(field) ? typeof value !== "string" || !value : typeof value !== "number" || !Number.isFinite(value)) return null;
    values[field] = typeof value === "string" ? value : money.includes(field) ? exactCurrency(value!) : plainNumber(value!);
  }
  const plain = say(key, values);
  const said = reason.code === "MONTH_LIMIT_REACHED" ? withScope(plain, reason.params) : plain;
  return SAYS_COST.has(key) ? said : withCost(said, reason.params);
}

/** A stored refusal text. Without a reason, or with one this version does not know: a general sentence and the text itself. */
function saidText(text: string, value: unknown, ofRun = false): Said {
  const reason = readReason(value);
  const sentence = reason && refusalSentence(reason, ofRun);
  return sentence ? { said: sentence, detail: sentenceOf(reason)?.detail ? text : null } : { said: generalWords(reason), detail: text };
}

/**
 * An approval that was recorded while the takeover behind it did not complete: that first, then the reason when the server knows one.
 * null: an older server, which sends no reason.
 */
export function saidHandoff(text: string | undefined, value: unknown): string | null {
  const reason = readReason(value);
  if (!reason) return null;
  const why = refusalSentence(reason);
  if (reason.code === "HANDOFF_INCOMPLETE") return withServerText(why ?? say("handoff"), text);
  return why ? withServerText(`${say("handoff")}\n\n${why}`, sentenceOf(reason)?.detail ? text : null) : withServerText(withCost(say("handoff"), reason.params), text);
}

/** Why a run ended. */
export const saidRunError = (text: string, reason: unknown): Said =>
  isLimitLost(text) ? { said: runCostCopy("limitLost"), detail: null } : saidText(text, reason, true);

/** Why a run was stopped, on the list of risks. */
export const saidRisk = (text: string, reason: unknown): Said => saidText(text, reason);

/** A refusal that the server wrote into the note of a step; null when the note is an agent's own. */
export function saidStepNote(step: { reasoning?: string | null; error?: string | null; noteReason?: unknown }): Said | null {
  const { reasoning, error, noteReason } = step;
  if (!reasoning) return null;
  const refusal = error ? `Step failed: ${error}` : null;
  const ours = refusal !== null && reasoning.startsWith(refusal);
  // An older server sends no reason; then its own words in front of the note tell.
  if (noteReason === undefined && !ours && !reasoning.startsWith("Stopped before its next call: ")) return null;
  const { said, detail } = saidText(reasoning, noteReason);
  // The server may add a sentence of its own behind the refusal.
  return { said, detail: detail ?? (ours ? reasoning.slice(refusal!.length).trim() || null : null) };
}

type Failure = { status?: unknown; code?: unknown; errorReason?: unknown; message?: unknown };

/** Why a request was refused, when its answer says so; null for every other failure. */
function refusalOf(error: unknown): Said | null {
  const { status, code, errorReason, message } = (error && typeof error === "object" ? error : {}) as Failure;
  if (typeof status !== "number" || status === 0 || status === 401) return null;
  // Behind a 5xx the text only says "Internal server error".
  const text = status < 500 && typeof message === "string" && message ? message : null;
  const given = readReason(errorReason);
  // The code of the answer is wider than the reason: an older server says SCOPE_STOPPED of every stop, also of a lock, of support or of a stop that could not be read.
  if (!given && code === "SCOPE_STOPPED") return { said: say("refused"), detail: text };
  const reason = given ?? (typeof code === "string" ? { code, params: {} } : null);
  const sentence = reason && refusalSentence(reason);
  if (sentence) return { said: sentence, detail: sentenceOf(reason)?.detail ? text : null };
  if (code === "SEAT_REQUIRED") return { said: say("seat"), detail: null };
  // A newer code comes with the server's text; that earlier work may have cost money is said without one too.
  return given && (text || given.params.mayHaveCost) ? { said: withCost(say("refused"), given.params), detail: text } : null;
}

/** The same as one text. */
export function knownRefusal(error: unknown): string | null {
  const refusal = refusalOf(error);
  return refusal && withServerText(refusal.said, refusal.detail);
}

/** The words for a refused request: 402, 403 and 409 are an answer of the server, not a fault of it. */
export const requestRefusal = (error: { status: number } & Failure): string | null =>
  knownRefusal(error) ?? ([402, 403, 409].includes(error.status) ? say("refused") : null);

/** The same for a place that can show the server's text small below. */
export const saidRequest = (error: { status: number; message: string } & Failure): Said =>
  refusalOf(error) ?? { said: say("refused"), detail: error.message };

/** For an alert, which has one text: the sentence, then what the server wrote. */
export const withServerText = (sentence: string, text: string | null | undefined): string =>
  text ? `${sentence}\n\n${say("general")}\n${text}` : sentence;
