import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, setAuthSessionAccessor } from "./api";
import {
  APPROVAL_TTL_MS, approveOffer, buildOffer, checkApproval, formatUsd, isLimitLost, limitChanged, parseQuoteReply, readRunApproval, reasonKey,
} from "./runCostConsent";
import { consentUnsupportedText, RUN_COST_COPY_FOR_TESTS, runCostCopy } from "./runCostConsentCopy";
import { RUN_COST_CONSENT_PHONE } from "./decisionQueueConfig";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));

// Synthetic values only.
const PID = "pipe_1";
const QID = "a".repeat(64);
const q = (over: Record<string, unknown> = {}) => ({
  version: "run-cost-quote.v1", pipelineId: PID, status: "verified", upperBoundUsd: "12.500000", taskBudgetUsd: "12.500000",
  enforcedBy: "provider-spend-cap", unverifiedReasons: [], quoteId: QID, ...over,
});
const reply = (quote: Record<string, unknown> = q(), consentRequired: unknown = true) => ({ quote, consentRequired });
const unverified = q({ status: "unverified", upperBoundUsd: null, taskBudgetUsd: "5.000000", enforcedBy: null, unverifiedReasons: ["spend-cap-off"] });
const unbounded = q({ status: "unbounded", upperBoundUsd: null, taskBudgetUsd: null, enforcedBy: null });

describe("MAL-02 phone cost consent", () => {
  it("flag is OFF", () => expect(RUN_COST_CONSENT_PHONE).toBe(false));

  it("reads a verified quote and shows the amount", () => {
    const o = buildOffer(parseQuoteReply(reply(), PID)!.quote, 1000);
    expect(o).toMatchObject({ amount: "$12.50", verified: true, reasons: [] });
  });

  it("shows an unverified budget with reasons, not as verified", () => {
    const o = buildOffer(parseQuoteReply(reply(unverified), PID)!.quote, 1000);
    expect(o).toMatchObject({ amount: null, budget: "$5.00", verified: false, reasons: ["spend-cap-off"] });
  });

  it("unknown is never an amount and never zero", () => {
    const o = buildOffer(parseQuoteReply(reply(unbounded), PID)!.quote, 1000);
    expect(o.amount).toBeNull();
    expect(o.budget).toBeNull();
    expect(o.verified).toBe(false);
    expect(approveOffer(o).consent.upperBoundUsd).toBeNull();
  });

  it("a real verified zero stays a zero limit, different from unknown", () => {
    const zero = buildOffer(parseQuoteReply(reply(q({ upperBoundUsd: "0.000000", taskBudgetUsd: "0.000000" })), PID)!.quote, 1000);
    expect(zero.amount).toBe("$0.00");
    expect(approveOffer(zero).consent.upperBoundUsd).toBe("0.000000");
  });

  it("formats from strings without float rounding", () => {
    expect(formatUsd("0.001500")).toBe("$0.0015");
    expect(formatUsd("100.000000")).toBe("$100.00");
    expect(formatUsd("0.100000")).toBe("$0.10");
    expect(() => formatUsd("1.5")).toThrow();
  });

  it.each([
    ["not an object", null],
    ["missing consentRequired", { quote: q() }],
    ["non-boolean consentRequired", reply(q(), "true")],
    ["wrong version", reply(q({ version: "v2" }))],
    ["other pipeline", reply(q({ pipelineId: "other" }))],
    ["bad status", reply(q({ status: "ok" }))],
    ["bad quote id", reply(q({ quoteId: "xyz" }))],
    ["verified without a limit", reply(q({ upperBoundUsd: null }))],
    ["verified with reasons", reply(q({ unverifiedReasons: ["spend-cap-off"] }))],
    ["verified budget differs from limit", reply(q({ taskBudgetUsd: "1.000000" }))],
    ["unverified with a limit", reply({ ...unverified, upperBoundUsd: "5.000000" })],
    ["unverified without reasons", reply({ ...unverified, unverifiedReasons: [] })],
    ["unbounded with a budget", reply({ ...unbounded, taskBudgetUsd: "1.000000" })],
    ["numeric limit", reply(q({ upperBoundUsd: 12.5 }))],
    ["zero as number", reply(q({ upperBoundUsd: 0 }))],
    ["a pipeline body", { id: PID, name: "x" }],
  ])("refuses %s", (_n, raw) => expect(parseQuoteReply(raw, PID)).toBeNull());

  it("approval carries exactly the shown quote id and limit", () => {
    const o = buildOffer(parseQuoteReply(reply(), PID)!.quote, 1000);
    const a = approveOffer(o);
    expect(a.consent).toEqual({ quoteId: QID, upperBoundUsd: "12.500000" });
    expect(checkApproval(a, o, PID, 1000 + APPROVAL_TTL_MS)).toBe("ok");
  });

  it("refuses an expired approval and a clock that went backwards", () => {
    const o = buildOffer(parseQuoteReply(reply(), PID)!.quote, 1000);
    const a = approveOffer(o);
    expect(checkApproval(a, o, PID, 1000 + APPROVAL_TTL_MS + 1)).toBe("expired");
    expect(checkApproval(a, o, PID, 999)).toBe("expired");
  });

  it("expires 120 s after it was shown, whatever the server's time says", () => {
    const shownAt = Date.parse("2026-12-23T10:00:00Z");
    const check = (validUntil: string, after: number) => {
      const o = buildOffer(parseQuoteReply(reply(q({ validUntil })), PID)!.quote, shownAt);
      return checkApproval(approveOffer(o), o, PID, shownAt + after);
    };
    // The phone's clock runs ahead of the server's: the approval still works.
    expect(check("2026-12-23T09:00:00.000Z", APPROVAL_TTL_MS)).toBe("ok");
    expect(check("2026-12-23T12:00:00+03:00", APPROVAL_TTL_MS + 1)).toBe("expired");
    expect(check("2026-12-23T10:08:00Z", APPROVAL_TTL_MS)).toBe("ok");
    expect(check("2026-12-23T10:08:00Z", APPROVAL_TTL_MS + 1)).toBe("expired");
  });

  it.each([null, "", "soon", 1798020000000, "2026-12-23", "2026-12-23T10:00:00", "2026-02-30T10:00:00Z", "2026-13-01T10:00:00Z", "2026-12-23T25:00:00Z", {}])(
    "refuses a quote with the malformed validUntil %j", validUntil => {
      expect(parseQuoteReply(reply(q({ validUntil })), PID)).toBeNull();
    });

  it("reads the approval recorded with a run; an unknown limit is never an amount", () => {
    const consentedAt = "2026-12-23T10:00:00.000Z", at = Date.parse(consentedAt);
    const read = (o: Record<string, unknown>) => readRunApproval({ status: "verified", upperBoundUsd: "12.500000", taskBudgetUsd: "12.500000", consentedAt, ...o });
    expect(read({})).toEqual({ amount: "$12.50", at });
    expect(read({ upperBoundUsd: "0.000000" })).toEqual({ amount: "$0.00", at });
    expect(read({ status: "unverified", upperBoundUsd: null })).toEqual({ amount: null, at });
    expect(read({ status: "unbounded", upperBoundUsd: null, taskBudgetUsd: null })).toEqual({ amount: null, at });
    for (const bad of [{ upperBoundUsd: null }, { upperBoundUsd: 12.5 }, { status: "ok" }, { consentedAt: null }, { consentedAt: "today" }]) expect(read(bad)).toBeNull();
    for (const none of [null, undefined, "x", []]) expect(readRunApproval(none)).toBeNull();
  });

  it("names the missing consent only for that 409, in either field", () => {
    expect(consentUnsupportedText(new ApiError(409, "conflict", "cost-consent-required"))).toBe(runCostCopy("phoneTooOld"));
    expect(consentUnsupportedText(new ApiError(409, "cost-consent-required"))).toBe(runCostCopy("phoneTooOld"));
    for (const e of [new ApiError(409, "conflict"), new ApiError(400, "x", "cost-consent-required"), new ApiError(409, "x", "cost-consent-stale"), null, "x"]) {
      expect(consentUnsupportedText(e)).toBeNull();
    }
  });

  it("copy: the recorded approval names its date, and an amount only when there is one", () => {
    for (const [loc, c] of Object.entries(RUN_COST_COPY_FOR_TESTS)) {
      expect(c.approvedUpTo.match(/\{\w+\}/g)?.sort(), loc).toEqual(["{amount}", "{date}"]);
      expect(c.approvedNoLimit.match(/\{\w+\}/g), loc).toEqual(["{date}"]);
      if (loc !== "en") for (const k of ["phoneTooOld", "approvedUpTo", "approvedNoLimit"] as const) expect(c[k], loc).not.toBe(RUN_COST_COPY_FOR_TESTS.en[k]);
    }
  });

  it("refuses an approval that does not match the offer or the pipeline", () => {
    const o = buildOffer(parseQuoteReply(reply(), PID)!.quote, 1000);
    const other = buildOffer(parseQuoteReply(reply(q({ quoteId: "b".repeat(64), upperBoundUsd: "99.000000", taskBudgetUsd: "99.000000" })), PID)!.quote, 1000);
    const a = approveOffer(o);
    expect(checkApproval(a, other, PID, 2)).toBe("mismatch");
    expect(checkApproval(a, o, "pipe_2", 2)).toBe("mismatch");
    expect(checkApproval({ ...a, consent: { ...a.consent, upperBoundUsd: null } }, o, PID, 2)).toBe("mismatch");
  });

  it("limitChanged tells a moved limit from another refusal", () => {
    const shown = parseQuoteReply(reply(), PID)!.quote;
    expect(limitChanged(shown, shown)).toBe("same");
    expect(limitChanged(shown, null)).toBe("unreadable");
    expect(limitChanged(shown, parseQuoteReply(reply(unbounded), PID)!.quote)).toBe("changed");
    expect(limitChanged(shown, { ...shown, quoteId: "c".repeat(64) })).toBe("changed");
  });

  it("recognises a run whose limit is no longer enforced", () => {
    expect(isLimitLost("cost-limit-not-enforced: The approved cost limit can no longer be guaranteed.")).toBe(true);
    for (const other of ["Step failed", "", null, undefined, 1]) expect(isLimitLost(other)).toBe(false);
  });

  it("keeps unknown reason codes as other", () => {
    expect(reasonKey("provider-google-price-unconfirmed")).toBe("google");
    expect(reasonKey("brand-new-reason")).toBe("other");
    expect(reasonKey("constructor")).toBe("other");
  });

  it("copy: every locale has every key, none empty, unknown is never zero", () => {
    const keys = Object.keys(RUN_COST_COPY_FOR_TESTS.en);
    expect(Object.keys(RUN_COST_COPY_FOR_TESTS)).toHaveLength(14);
    for (const [loc, c] of Object.entries(RUN_COST_COPY_FOR_TESTS)) {
      expect(Object.keys(c).sort(), loc).toEqual([...keys].sort());
      for (const v of Object.values(c)) expect(v.trim().length).toBeGreaterThan(0);
      expect(c.unknown).not.toMatch(/0/);
    }
    expect(runCostCopy("unknown")).toBe("Unknown");
  });
});

describe("api: costQuote and costConsent on the run request", () => {
  afterEach(() => vi.unstubAllGlobals());
  function capture() {
    const calls: { url: string; body: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      calls.push({ url: String(url).replace(/\?once=[0-9a-f-]{36}$/, ""), body: init?.body ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ id: "run_1", pipelineId: PID }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    setAuthSessionAccessor(null);
    return calls;
  }
  it("sends costConsent only when given, exactly as approved", async () => {
    const calls = capture();
    await api.triggerRun("tok", PID, undefined, { costConsent: { quoteId: QID, upperBoundUsd: null } }).catch(() => {});
    await api.triggerRun("tok", PID).catch(() => {});
    const runs = calls.filter((c) => c.url.endsWith("/run"));
    expect(runs[0]?.body.costConsent).toEqual({ quoteId: QID, upperBoundUsd: null });
    expect(runs[1] && "costConsent" in runs[1].body).toBe(false);
  });
  it("costQuote posts to the quote route", async () => {
    const calls = capture();
    await api.costQuote("tok", PID).catch(() => {});
    expect(calls.some((c) => c.url.endsWith(`/pipelines/${PID}/cost-quote`))).toBe(true);
  });
});
