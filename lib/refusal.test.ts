import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));

import { ApiError } from "./api";
import { errorMessage, messageForApiStatus, setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { knownRefusal, readReason, refusalSentence, saidHandoff, saidRequest, saidRisk, saidRunError, saidStepNote, withServerText } from "./refusal";
import { REFUSAL_COPY } from "./refusalCopy";
import { runCostCopy } from "./runCostConsentCopy";

/** Every code of the server (platform `refusal-reason.ts`) that has a sentence. */
const CODES = ["RUN_LIMIT_TOO_SMALL", "MONTH_LIMIT_REACHED", "RUN_BUDGET_NO_ROOM", "JOB_BUDGET_EXHAUSTED", "RUN_BUDGET_EXHAUSTED", "ACTION_OVER_BUDGET", "RUN_COST_SHARE",
  "CONNECTOR_CAP_REACHED", "BUDGET_INVALID", "SPEND_BUDGET_UNREADABLE", "RUN_BUDGET_UNREADABLE", "STOP_UNREADABLE", "SPEND_UNAVAILABLE", "OWN_KEY_NEEDED", "MEMBER_KEY_NEEDED",
  "SPEND_PRICE_UNKNOWN", "TEAM_MODEL_DENIED", "SPEND_COMPANY_NEEDED", "SPEND_COMPANY_INACTIVE", "SPEND_COST_WAITING", "SPEND_HALTED", "SCOPE_STOPPED", "AGENT_LOCKED",
  "STOPPED_BY_SUPPORT", "STEP_FAILURES", "RUN_TIMED_OUT", "RUN_STOPPED", "RUN_CHANGED", "STEP_ATTEMPT_SUPERSEDED", "ACTION_NOT_RUN", "CALL_NOT_SENT", "VOICE_AGENT_DISABLED",
  "VOICE_AGENT_INACTIVE", "OUTSIDE_CALL_WINDOW", "VOICE_CALL_LIMIT", "VOICE_QUOTA_UNREADABLE", "SPEND_OUTCOME_UNKNOWN", "SPEND_STOPPED", "RUN_LOOP_LIMIT", "cost-limit-not-enforced",
  "JOB_BUDGET_OVER_AFTER_WORK", "RUN_BUDGET_EXHAUSTED_AFTER_ACTION", "STOPPED_AFTER_WORK", "TEAM_RULES_UNREADABLE", "CONNECTOR_CAP_GONE", "HANDOFF_INCOMPLETE"];
/** Known to the server, but it knows no more than its text; the last two are not known at all. */
const GENERAL = ["RUN_WAITS", "RUN_RETRIES_EXHAUSTED", "RUN_FAILED_UNSPECIFIED", "JOB_SCOPE_MISMATCH", "MEDIA_AUTHORITY_CONFLICT", "COMPARE_ALL_FAILED", "A_CODE_FROM_LATER", "toString"];
const params = { limitUsd: 0.5, callUsd: 0.734, leftUsd: 0.31, neededUsd: 0.930001, costUsd: 1.25, budgetUsd: 2, percent: 60, count: 5, agent: "Ada", scope: "project", seconds: 90 };
const reason = (code: string, values: object = {}) => ({ code, params: values as Record<string, string | number> });

beforeEach(() => setLocale("en", { persist: false }));
afterEach(() => setLocale("en", { persist: false }));

describe("a code in words", () => {
  it.each(SUPPORTED_LOCALES)("%s says every code with its values, in words of its own", locale => {
    setLocale(locale, { persist: false });
    for (const code of CODES) {
      const said = refusalSentence({ code, params });
      expect(said?.length, code).toBeGreaterThan(5);
      expect(said, code).not.toMatch(/undefined|[{}]|NaN/);
    }
    for (const code of GENERAL) expect(refusalSentence({ code, params }), code).toBeNull();
    expect(refusalSentence({ code: "RUN_LIMIT_TOO_SMALL", params }))
      .toContain(new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(0.930001));
    expect(refusalSentence({ code: "AGENT_LOCKED", params })).toContain("Ada");
    const own = REFUSAL_COPY[locale] as Record<string, string>, english = REFUSAL_COPY.en as Record<string, string>;
    const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
    expect(Object.keys(own)).toEqual(Object.keys(english));
    for (const key of Object.keys(english)) {
      expect(holes(own[key]!), key).toEqual(holes(english[key]!));
      if (locale !== "en") expect(own[key], key).not.toBe(english[key]);
    }
  });

  it("speaks politely in Turkish", () => {
    for (const text of Object.values(REFUSAL_COPY.tr))
      expect(text).not.toMatch(/(?:^|\s)(?:dene|seç|başlat|yükselt|yap|ekle|bak|sor|bekle|düzelt|iste|koltuğun|okuyabilirsin)(?:[.;,\s]|$)/i);
  });

  it("does not say of an open call that nothing was sent or paid", () => {
    const open = refusalSentence(reason("SPEND_OUTCOME_UNKNOWN"))!;
    expect(open).toContain("may already have been charged");
    expect(open).not.toMatch(/not (?:run|sent|charged)|nothing/i);
  });

  it("tells only a job that is out of money to raise the budget, and names the owner of a limit", () => {
    expect(refusalSentence(reason("JOB_BUDGET_EXHAUSTED", { limit: "usd" }))).toContain("Raise the budget");
    for (const values of [{ limit: "time" }, {}]) expect(refusalSentence(reason("JOB_BUDGET_EXHAUSTED", values))).not.toMatch(/budget/i);
    expect(refusalSentence(reason("MONTH_LIMIT_REACHED", { scope: "agent" }))).toContain("limit of the agent");
    expect(refusalSentence(reason("SPEND_STOPPED", { scope: "a later one" }))).toBe("A spending limit was reached.");
  });

  it("builds no sentence without its values, and reads odd answers as no reason", () => {
    expect(refusalSentence(reason("RUN_LIMIT_TOO_SMALL", { limitUsd: 1 }))).toBeNull();
    expect(refusalSentence(reason("STEP_FAILURES", { count: "5" }))).toBeNull();
    for (const odd of [undefined, null, 5, "x", [], {}, { code: 3 }]) expect(readReason(odd)).toBeNull();
    expect(readReason({ code: "X", params: [1] })).toEqual({ code: "X", params: {} });
    expect(readReason({ code: "X", params: { a: 1, b: {} } })).toEqual({ code: "X", params: { a: 1 } });
  });
});

describe("work before the refusal that may have cost money", () => {
  /** Codes whose own sentence says it. */
  const SAY_IT = ["JOB_BUDGET_EXHAUSTED", "RUN_BUDGET_EXHAUSTED", "ACTION_OVER_BUDGET", "RUN_COST_SHARE", "SPEND_BUDGET_UNREADABLE", "RUN_BUDGET_UNREADABLE", "STOP_UNREADABLE", "SPEND_UNAVAILABLE",
    "SPEND_OUTCOME_UNKNOWN", "RUN_LOOP_LIMIT", "cost-limit-not-enforced", "JOB_BUDGET_OVER_AFTER_WORK", "RUN_BUDGET_EXHAUSTED_AFTER_ACTION", "STOPPED_AFTER_WORK", "BUDGET_INVALID"];
  /** Codes with a sentence of their own then, which says it before the invitation. */
  const OWN_ORDER = ["SPEND_COMPANY_NEEDED", "SPEND_COMPANY_INACTIVE"];
  it.each(SUPPORTED_LOCALES)("%s says it once behind every sentence that does not say it itself, and only when the server does", locale => {
    setLocale(locale, { persist: false });
    const { paidBefore } = REFUSAL_COPY[locale];
    for (const code of CODES) {
      const plain = refusalSentence({ code, params })!, paid = refusalSentence({ code, params: { ...params, mayHaveCost: 1 } })!;
      if (SAY_IT.includes(code)) { expect(paid, code).toBe(plain); continue; }
      if (OWN_ORDER.includes(code)) { expect(paid, code).toBe(REFUSAL_COPY[locale].companyPaid); continue; }
      expect(plain, code).not.toContain(paidBefore);
      expect(paid, code).toBe(`${plain}${plain.endsWith("。") ? "" : " "}${paidBefore}`);
    }
  });

  it("no sentence of work that ran invites to start again or says that nothing was spent", () => {
    for (const code of SAY_IT) {
      const said = refusalSentence({ code, params })!;
      expect(said, code).not.toMatch(/nothing (?:more )?was|then (?:start|try) again|To go on, start/i);
      if (code !== "RUN_COST_SHARE") expect(said, code).toMatch(/may (?:already )?have (?:cost money|been charged)/);
    }
    for (const locale of SUPPORTED_LOCALES) expect(runCostCopy("limitLost", locale), locale).not.toMatch(/nothing more was spent|daha fazla harcama yapılmadı|nichts weiter ausgegeben/);
    // Every language has the same middle sentence, "Work that already ran may have cost money", in all three texts.
    for (const locale of SUPPORTED_LOCALES) {
      const { budgetUsed, jobLimit } = locale === "en" ? REFUSAL_COPY.en : REFUSAL_COPY[locale];
      const paid = budgetUsed.split(/(?<=[.。।])\s*/)[1]!;
      expect(paid.length, locale).toBeGreaterThan(8);
      for (const said of [runCostCopy("limitLost", locale), jobLimit]) expect(said, locale).toContain(paid);
    }
  });

  it("a later code with it says it beside the server's text", () => {
    const later = reason("A_CODE_FROM_LATER", { mayHaveCost: 1 });
    expect(saidRunError("raw", later)).toEqual({ said: `${REFUSAL_COPY.en.paidBefore} The server’s message:`, detail: "raw" });
    expect(saidRequest({ status: 422, code: "X", message: "raw", errorReason: later })).toEqual({ said: `The server refused this. ${REFUSAL_COPY.en.paidBefore}`, detail: "raw" });
    // Behind a 5xx there is no text worth showing, but the money is said.
    expect(knownRefusal({ status: 500, message: "Internal server error", errorReason: later })).toBe(`The server refused this. ${REFUSAL_COPY.en.paidBefore}`);
    expect(knownRefusal({ status: 500, message: "Internal server error", errorReason: reason("A_CODE_FROM_LATER") })).toBeNull();
  });

  it("an approval whose takeover did not complete: the decision first, then the reason that is known", () => {
    const { handoff, globalStop, paidBefore } = REFUSAL_COPY.en;
    for (const older of [undefined, null, "x"]) expect(saidHandoff("raw", older)).toBeNull();
    expect(saidHandoff("raw", reason("HANDOFF_INCOMPLETE"))).toBe(`${handoff}\n\nThe server’s message:\nraw`);
    expect(saidHandoff(undefined, reason("HANDOFF_INCOMPLETE", { mayHaveCost: 1 }))).toBe(`${handoff} ${paidBefore}`);
    expect(saidHandoff("raw", reason("SCOPE_STOPPED"))).toBe(`${handoff}\n\n${globalStop}`);
    expect(saidHandoff("raw", reason("A_CODE_FROM_LATER", { mayHaveCost: 1 }))).toBe(`${handoff} ${paidBefore}\n\nThe server’s message:\nraw`);
  });
});

describe("a stored text", () => {
  const general = "The server’s message:";
  it.each([["an older server", undefined], ["a text the server does not know", null], ["a later code", reason("A_CODE_FROM_LATER")]])("%s: a general sentence with the text below", (_, value) => {
    expect(saidRunError("ECONNRESET", value)).toEqual({ said: general, detail: "ECONNRESET" });
    expect(saidRisk("5 unanswered messages", value)).toEqual({ said: general, detail: "5 unanswered messages" });
  });

  it("says a known code; the text stays below where the sentence alone would hide something", () => {
    expect(saidRunError("Monthly spend limit reached", reason("MONTH_LIMIT_REACHED"))).toEqual({ said: REFUSAL_COPY.en.monthLimit, detail: null });
    expect(saidRunError("raw", reason("SPEND_OUTCOME_UNKNOWN")).detail).toBe("raw");
    expect(saidRunError("raw", reason("SPEND_STOPPED", { scope: "company" })).said).toBe("This run stopped because a spending limit was reached. It is the limit of the company.");
    expect(saidRunError("cost-limit-not-enforced: x", undefined)).toEqual({ said: runCostCopy("limitLost"), detail: null });
  });

  it("leaves an agent's own note alone", () => {
    expect(saidStepNote({ reasoning: "I read the report." })).toBeNull();
    expect(saidStepNote({ reasoning: "Step failed: I will try another way", error: "ECONNRESET" })).toBeNull();
    expect(saidStepNote({ reasoning: null })).toBeNull();
  });

  it("says a refusal in the note of a step, with what the server wrote behind it", () => {
    const error = "Provider spend blocked: company";
    expect(saidStepNote({ reasoning: `Step failed: ${error}`, error, noteReason: reason("SPEND_STOPPED", { scope: "company" }) }))
      .toEqual({ said: "A spending limit was reached. It is the limit of the company.", detail: null });
    expect(saidStepNote({ reasoning: `Step failed: ${error} Two calls were kept.`, error, noteReason: reason("SPEND_STOPPED") })!.detail).toBe("Two calls were kept.");
    expect(saidStepNote({ reasoning: "Stopped before its next call: Global stop is engaged (tenant)", noteReason: reason("SCOPE_STOPPED") }))
      .toEqual({ said: REFUSAL_COPY.en.globalStop, detail: null });
    // An older server
    for (const step of [{ reasoning: `Step failed: ${error}`, error }, { reasoning: "Stopped before its next call: x" }])
      expect(saidStepNote(step)).toEqual({ said: general, detail: step.reasoning });
  });
});

describe("a refused request", () => {
  it("402, 403 and 409 are no fault of the server, with a reason or without", () => {
    for (const status of [402, 403, 409]) for (const code of [undefined, "OTHER"]) expect(messageForApiStatus(status, code)).toBe("The server refused this.");
    expect(messageForApiStatus(402, "SPEND_STOPPED")).toBe("A spending limit was reached.");
    expect(messageForApiStatus(403, "SEAT_REQUIRED")).toBe(REFUSAL_COPY.en.seat);
    expect(messageForApiStatus(429)).toBe(t("common.serverError"));
  });

  it("reads the reason before the code, which is wider", () => {
    const stop = (code: string, values = {}) => ({ status: 409, code: "SCOPE_STOPPED", message: "raw", errorReason: reason(code, values) });
    expect(errorMessage(stop("AGENT_LOCKED", { agent: "Ada" }))).toContain("“Ada” was locked");
    expect(errorMessage(stop("STOPPED_BY_SUPPORT"))).toBe(REFUSAL_COPY.en.support);
    expect(errorMessage(stop("STOP_UNREADABLE"))).toBe(REFUSAL_COPY.en.unreadable);
  });

  it("a stop of an older server is not guessed to be the global one", () => {
    expect(errorMessage(new ApiError(409, "This work was stopped by support", "SCOPE_STOPPED"))).toBe("The server refused this.\n\nThe server’s message:\nThis work was stopped by support");
    expect(messageForApiStatus(409, "SCOPE_STOPPED")).toBe("The server refused this.");
  });

  it("the server's text of a real ApiError is not lost, neither for a later code nor for a sentence said of several reasons", () => {
    const thrown = (code: string) => Object.assign(new ApiError(422, "Raw words", code), { errorReason: reason(code) });
    expect(errorMessage(thrown("A_LATER_CODE"))).toBe("The server refused this.\n\nThe server’s message:\nRaw words");
    expect(errorMessage(thrown("CALL_NOT_SENT"))).toBe(`${REFUSAL_COPY.en.callNotSent}\n\nThe server’s message:\nRaw words`);
  });

  it("a 422 with a code does not send the person to their own input", () => {
    expect(messageForApiStatus(422)).toBe(t("common.invalidInput"));
    expect(messageForApiStatus(422, "SPEND_HALTED")).toBe(REFUSAL_COPY.en.halted);
    expect(errorMessage({ status: 422, code: "RUN_WAITS", message: "Provider spend blocked: the run waits", errorReason: reason("RUN_WAITS") }))
      .toBe("The server refused this.\n\nThe server’s message:\nProvider spend blocked: the run waits");
  });

  it("a call whose end is open stays open, and an unknown 500 stays a fault of the server", () => {
    expect(errorMessage({ status: 500, code: "SPEND_OUTCOME_UNKNOWN", message: "Internal server error", errorReason: reason("SPEND_OUTCOME_UNKNOWN") })).toBe(REFUSAL_COPY.en.outcomeUnknown);
    expect(errorMessage({ status: 500, message: "Internal server error", errorReason: reason("A_CODE_FROM_LATER") })).toBe(t("common.serverError"));
  });

  it("a company that is missing: the warning stands before the invitation when something ran before", () => {
    for (const code of ["SPEND_COMPANY_NEEDED", "SPEND_COMPANY_INACTIVE"]) {
      expect(errorMessage({ status: 409, code, message: "raw", errorReason: reason(code) })).toBe(REFUSAL_COPY.en.company);
      const paid = errorMessage({ status: 409, code, message: "raw", errorReason: reason(code, { mayHaveCost: 1 }) });
      expect(paid).toBe(REFUSAL_COPY.en.companyPaid);
      expect(paid.indexOf("may have cost money")).toBeLessThan(paid.indexOf("try again"));
    }
  });

  it("a budget that is not valid says once that earlier work may have cost money", () => {
    for (const params of [{}, { mayHaveCost: 1 }])
      expect(errorMessage({ status: 409, code: "BUDGET_INVALID", message: "raw", errorReason: reason("BUDGET_INVALID", params) }).match(/may have cost money/g)).toHaveLength(1);
  });

  it("codes this app already says keep their sentence; no connection and a lost sign-in are no refusal", () => {
    expect(messageForApiStatus(403, "ACCOUNT_CLOSED")).toBe(t("closedAccount.title"));
    expect(messageForApiStatus(409, "REQUEST_RUNNING")).toBe(t("paid.running"));
    expect(messageForApiStatus(409, "REQUEST_OUTCOME_UNKNOWN")).toBe(t("paid.before"));
    for (const status of [0, 401]) expect(knownRefusal({ status, code: "SPEND_STOPPED" })).toBeNull();
    for (const odd of [null, undefined, "x", new Error("x")]) expect(knownRefusal(odd)).toBeNull();
  });

  it("where the text has a place of its own, it stands below a general sentence", () => {
    expect(saidRequest({ status: 403, message: "Insufficient permissions" })).toEqual({ said: "The server refused this.", detail: "Insufficient permissions" });
    expect(saidRequest({ status: 403, code: "SEAT_REQUIRED", message: "raw" })).toEqual({ said: REFUSAL_COPY.en.seat, detail: null });
    expect(saidRequest({ status: 422, code: "X", message: "raw", errorReason: reason("X") })).toEqual({ said: "The server refused this.", detail: "raw" });
    expect(saidRequest({ status: 422, code: "CALL_NOT_SENT", message: "raw", errorReason: reason("CALL_NOT_SENT") }).detail).toBe("raw");
    expect(withServerText("Said.", undefined)).toBe("Said.");
  });
});
