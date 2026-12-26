import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ api: { listApprovalsPage: vi.fn() }, apiFetch: vi.fn() }));
vi.mock("./i18n", () => ({ getLocale: () => "en" }));

import {
  buildDecisionBody, checkReason, externalControlView, parseControlReview, parseHealth, readApprovalStatus,
  resolveUncertain, sendDecision, UNKNOWN_HEALTH, externalAutomationEnabled,
} from "./externalAutomation";
import { api, apiFetch } from "./api";
import { fetchHealth, postExternalDecision } from "./externalAutomation";
import { EXTERNAL_COPY_FOR_TESTS } from "./externalAutomationCopy";
import { SUPPORTED_LOCALES } from "./localeRegistry";

const row = { id: "ap1", runId: "run1" };
const review = (o: Record<string, unknown> = {}) => ({
  approvalId: "ap1", runId: "run1", userId: "u1", connectionId: "c1", targetId: "ex-9", action: "STOP", revision: "a".repeat(64), ...o,
});
const card = (o: Record<string, unknown> = {}) => ({ ...row, type: "EXTERNAL_CONTROL", status: "PENDING", controlReview: review(), ...o });

describe("MOB-14 flag and review", () => {
  it("is OFF and the card keeps the generic path", () => {
    for (const value of [undefined, "", "0", "true"]) {
      vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", value);
      expect(externalAutomationEnabled()).toBe(false);
    }
    vi.unstubAllEnvs();
    expect(externalControlView(card())).toBeNull();
  });
  it("accepts only the exact server review of this row", () => {
    expect(externalControlView(card(), true)?.needsReason).toBe(true);
    expect(externalControlView(card({ controlReview: review({ action: "RETRY" }) }), true)?.needsReason).toBe(false);
    for (const action of ["PAUSE", "RESUME"]) expect(externalControlView(card({ controlReview: review({ action }) }), true)).toMatchObject({ action, needsReason: false });
    for (const bad of [
      review({ action: "TRIGGER" }), review({ action: "pause" }), review({ approvalId: "other" }), review({ runId: "other" }),
      review({ revision: "xyz" }), review({ targetId: "a b" }), { ...review(), extra: 1 }, null, "x", [],
    ]) expect(parseControlReview(bad, row)).toBeNull();
    expect(externalControlView(card({ type: "SPEND" }), true)).toBeNull();
    expect(externalControlView(card({ status: "APPROVED" }), true)).toBeNull();
    expect(externalControlView(card({ controlReview: undefined }), true)).toBeNull();
  });
});

describe("decision body", () => {
  const stop = externalControlView(card(), true)!;
  const retry = externalControlView(card({ controlReview: review({ action: "RETRY" }) }), true)!;
  it("STOP approve needs a written reason, echoes the review", () => {
    expect(buildDecisionBody(stop, "APPROVED", "  ")).toBeNull();
    expect(buildDecisionBody(stop, "APPROVED", "x".repeat(4001))).toBeNull();
    expect(buildDecisionBody(stop, "APPROVED", " hung job ")).toEqual({ decision: "APPROVED", controlReview: review(), reason: "hung job" });
  });
  it("RETRY approve needs no reason; reject never carries the review", () => {
    expect(buildDecisionBody(retry, "APPROVED", "")).toEqual({ decision: "APPROVED", controlReview: review({ action: "RETRY" }) });
    expect(buildDecisionBody(stop, "REJECTED", "")).toEqual({ decision: "REJECTED" });
    expect(buildDecisionBody(stop, "REJECTED", "no")).toEqual({ decision: "REJECTED", reason: "no" });
    expect(checkReason("a")).toEqual({ ok: true, reason: "a" });
  });
});

describe("uncertain outcome is never retried", () => {
  it("recorded only on an exact success body", async () => {
    const post = vi.fn().mockResolvedValue({ success: true, decision: "APPROVED" });
    expect(await sendDecision(post, "APPROVED")).toEqual({ state: "recorded", decision: "APPROVED" });
    expect(post).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["network", new Error("Network request failed")], ["timeout", Object.assign(new Error("t"), { status: 408 })],
    ["429", Object.assign(new Error("r"), { status: 429 })], ["500", Object.assign(new Error("s"), { status: 500 })],
    ["502", Object.assign(new Error("s"), { status: 502 })],
    ["409 (maybe decided elsewhere)", Object.assign(new Error("s"), { status: 409 })],
    ["401", Object.assign(new Error("s"), { status: 401 })],
  ])("%s is UNCERTAIN, one call", async (_n, err) => {
    const post = vi.fn().mockRejectedValue(err);
    const conflict = (err as { status?: number }).status === 409 ? { conflict: "other" } : {};
    expect(await sendDecision(post, "APPROVED")).toEqual({ state: "uncertain", ...conflict });
    expect(post).toHaveBeenCalledTimes(1);
  });
  it("a malformed or mismatching 200 is UNCERTAIN", async () => {
    for (const body of [null, {}, { success: true }, { success: true, decision: "REJECTED" }, "ok"]) {
      expect(await sendDecision(vi.fn().mockResolvedValue(body), "APPROVED")).toEqual({ state: "uncertain" });
    }
  });
  it.each([400, 403, 404])("%i is a definite refusal", async (status) => {
    expect(await sendDecision(vi.fn().mockRejectedValue(Object.assign(new Error("x"), { status })), "APPROVED")).toEqual({ state: "refused", status });
    expect(await sendDecision(vi.fn().mockRejectedValue(Object.assign(new Error("x"), { status: 403, code: "SEAT_REQUIRED" })), "APPROVED")).toEqual({ state: "refused", status: 403, seat: true });
  });
  it("one read resolves it; failure or unknown stays uncertain; PENDING means not recorded (no send)", async () => {
    expect(await resolveUncertain(async () => "APPROVED")).toEqual({ state: "recorded", decision: "APPROVED" });
    expect(await resolveUncertain(async () => "REJECTED")).toEqual({ state: "recorded", decision: "REJECTED" });
    expect(await resolveUncertain(async () => "EXPIRED")).toEqual({ state: "expired" });
    expect(await resolveUncertain(async () => "PENDING")).toEqual({ state: "not_recorded" });
    expect(await resolveUncertain(async () => null)).toEqual({ state: "uncertain" });
    expect(await resolveUncertain(async () => { throw new Error("x"); })).toEqual({ state: "uncertain" });
  });
  it("readApprovalStatus finds the list holding the id", async () => {
    const list = vi.mocked(api.listApprovalsPage);
    list.mockImplementation(async (_t, st) => ({ approvals: st === "REJECTED" ? [{ id: "ap1" } as never] : [], nextCursor: null }));
    expect(await readApprovalStatus("t", "ap1")).toBe("REJECTED");
    list.mockResolvedValue({ approvals: [], nextCursor: null });
    expect(await readApprovalStatus("t", "ap1")).toBeNull();
  });
});

describe("health display", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const base = (o: Record<string, unknown> = {}) => ({
    connectionId: "c1", platform: "N8N", verdict: "OK", lastFailureAt: null, lateBySec: 0, checkedAt: "2026-12-21T09:59:00Z",
    lastSuccess: { at: "2026-12-21T09:00:00Z", basis: "finished", ageSec: 3600, externalId: "e", workflowName: null, cost: null },
    query: { lastQueriedAt: "2026-12-21T09:59:00Z", status: "ACTIVE", error: null, enabled: true },
    cost: { reportedRuns: 2, unknownRuns: 3, operations: null, money: [] }, ...o,
  });
  it("shows the server verdict", () => {
    expect(parseHealth(base(), "c1", now)).toMatchObject({ verdict: "OK", basis: "finished", pollError: false, costReportedRuns: 2, costUnknownRuns: 3 });
    expect(parseHealth(base({ verdict: "LATE", lateBySec: 90 }), "c1", now).lateBySec).toBe(90);
    expect(parseHealth(base({ verdict: "NO_SUCCESS", lastSuccess: null }), "c1", now)).toMatchObject({ verdict: "NO_SUCCESS", lastSuccessAt: null });
    expect(parseHealth(base({ lastSuccess: { ...base().lastSuccess, basis: "started" } }), "c1", now).basis).toBe("started");
  });
  it("a poll error is a warning, not a verdict", () => {
    const h = parseHealth(base({ query: { error: "boom", status: "ERROR" } }), "c1", now);
    expect(h.verdict).toBe("OK");
    expect(h.pollError).toBe(true);
  });
  it("malformed, foreign or stale reads are UNKNOWN, never OK", () => {
    for (const bad of [
      null, [], {}, base({ connectionId: "c2" }), base({ verdict: "FINE" }), base({ checkedAt: "nope" }),
      base({ checkedAt: "2026-12-21T09:00:00Z" }), base({ checkedAt: "2026-12-21T11:00:00Z" }),
      base({ lastSuccess: null }), base({ verdict: "NO_SUCCESS" }), base({ lateBySec: 5 }), base({ lateBySec: -1 }),
      base({ lastSuccess: { at: "x", basis: "finished" } }), base({ lastSuccess: { at: "2026-12-21T09:00:00Z", basis: "polled" } }),
    ]) expect(parseHealth(bad, "c1", now)).toEqual(UNKNOWN_HEALTH);
  });
  it("unknown cost counts stay null, never zero", () => {
    const h = parseHealth(base({ cost: undefined }), "c1", now);
    expect(h.costReportedRuns).toBeNull();
    expect(h.costUnknownRuns).toBeNull();
  });
});

describe("copy", () => {
  it("every locale has every key, none empty", () => {
    const en = Object.keys(EXTERNAL_COPY_FOR_TESTS.en);
    for (const l of SUPPORTED_LOCALES) {
      expect(Object.keys(EXTERNAL_COPY_FOR_TESTS[l]).sort()).toEqual([...en].sort());
      for (const v of Object.values(EXTERNAL_COPY_FOR_TESTS[l])) expect(v.trim().length).toBeGreaterThan(0);
    }
  });
  it("uncertain copy never promises a retry or a result", () => {
    expect(EXTERNAL_COPY_FOR_TESTS.en.uncertain).toMatch(/Nothing is sent again/);
    expect(EXTERNAL_COPY_FOR_TESTS.en.approved).toMatch(/not confirmed/);
  });
});

describe("network wrappers", () => {
  it("the decide POST is never replayed after a token refresh", async () => {
    vi.mocked(apiFetch).mockResolvedValue({});
    await postExternalDecision("t", "ap1", { decision: "REJECTED" });
    const [path, opts] = vi.mocked(apiFetch).mock.calls.at(-1)!;
    expect(path).toBe("/approvals/ap1/decide");
    expect(opts?.method).toBe("POST");
    expect(opts?.canReplayAfterRefresh?.()).toBe(false);
  });
  it("health: server 404 (flag off), bad id or a throw is UNKNOWN", async () => {
    vi.mocked(apiFetch).mockClear();
    vi.mocked(apiFetch).mockRejectedValue(Object.assign(new Error("n"), { status: 404 }));
    expect(await fetchHealth("t", "c1")).toEqual(UNKNOWN_HEALTH);
    expect(await fetchHealth("t", "../x")).toEqual(UNKNOWN_HEALTH);
    expect(vi.mocked(apiFetch)).toHaveBeenCalledTimes(1);
  });
  it("a recorded read order puts EXPIRED before REJECTED", async () => {
    const seen: string[] = [];
    vi.mocked(api.listApprovalsPage).mockImplementation(async (_t, st) => { seen.push(String(st)); return { approvals: [], nextCursor: null }; });
    await readApprovalStatus("t", "ap1");
    expect(seen).toEqual(["PENDING", "APPROVED", "EXPIRED", "REJECTED"]);
  });
});
