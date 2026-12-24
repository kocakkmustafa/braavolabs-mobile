import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Pipeline, Run, RunDetail } from "./api";
import { acknowledgedRunId, LAUNCH_AUTHORITY, launchBlockKey, launchBudget, observedHost, parseBudgetInput, hostLabelKey } from "./templateLaunch";

const scope = { pipelineId: "p1", companyId: "c1" };
const pipe = (o: Partial<Pipeline> = {}) =>
  ({ id: "p1", companyId: "c1", company: { status: "ACTIVE" }, name: "t", description: null, steps: [], createdAt: "", ...o }) as Pipeline;
const run = (o: Partial<Run> = {}) => ({ id: "r_1", pipelineId: "p1", companyId: "c1", ...o }) as Run;

describe("launchBlockKey", () => {
  it("allows an active or draft company in scope", () => {
    expect(launchBlockKey(pipe(), scope)).toBeNull();
    expect(launchBlockKey(pipe({ company: { status: "DRAFT" } }), scope)).toBeNull();
  });
  it("blocks paused, archived and unknown company states", () => {
    expect(launchBlockKey(pipe({ company: { status: "PAUSED" } }), scope)).toBe("workflowDetail.companyPaused");
    expect(launchBlockKey(pipe({ company: { status: "ARCHIVED" } }), scope)).toBe("workflowDetail.companyArchived");
    expect(launchBlockKey(pipe({ company: null }), scope)).toBe("workflowDetail.companyUnavailable");
    expect(launchBlockKey(pipe({ company: { status: "WHAT" } }), scope)).toBe("workflowDetail.companyUnavailable");
  });
  it("blocks when the fresh read is another pipeline or company, or missing", () => {
    expect(launchBlockKey(pipe({ id: "p2" }), scope)).toBe("workflowDetail.companyUnavailable");
    expect(launchBlockKey(pipe({ companyId: "c2" }), scope)).toBe("workflowDetail.companyUnavailable");
    expect(launchBlockKey(null, scope)).toBe("workflowDetail.companyUnavailable");
    expect(launchBlockKey(pipe(), { pipelineId: "p1", companyId: "" })).toBe("workflowDetail.companyUnavailable");
  });
});

describe("acknowledgedRunId", () => {
  it("returns the id of a run in scope", () => {
    expect(acknowledgedRunId(run(), scope)).toBe("r_1");
    expect(acknowledgedRunId(run({ pipelineId: undefined, companyId: undefined }), scope)).toBe("r_1");
    // The server's real row names the company workspaceId and has no companyId.
    expect(acknowledgedRunId({ id: "r_1", pipelineId: "p1", workspaceId: "c1" } as unknown as Run, scope)).toBe("r_1");
  });
  it("throws on a missing, malformed or foreign acknowledgement", () => {
    const bad = [null, undefined, run({ id: "" }), run({ id: "a/b" }), run({ id: "x".repeat(65) }),
      run({ pipelineId: "p2" }), run({ companyId: "c2" }), { id: "r_1", workspaceId: "c2" } as unknown as Run, { id: 5 } as unknown as Run];
    for (const b of bad) expect(() => acknowledgedRunId(b, scope)).toThrow("Invalid run acknowledgement");
  });
});

describe("observedHost", () => {
  it("is unknown unless the server says otherwise, and a bare computer claim is not enough", () => {
    expect(observedHost({ id: "r" } as RunDetail)).toBe("unknown");
    expect(observedHost({ id: "r", executionHost: "server" } as RunDetail)).toBe("server");
    expect(observedHost({ id: "r", status: "RUNNING", executionHost: "computer" } as RunDetail)).toBe("unknown");
  });
});

describe("observedHost computer", () => {
  const S = "11111111-1111-1111-1111-111111111111", at = "2026-12-20T10:00:00.000Z";
  const live = () => ({
    id: "r", status: "RUNNING", executionHost: "computer",
    executionAssignment: { sessionId: S, revision: 1, runId: "r", computer: "abcdef012345", ttlMs: 5000, stepId: "s1", startedAt: at },
    workSessionUsage: { version: "work-session-usage.v1", operation: "replace", closed: false, sessionId: S, revision: 1, jobs: [{ runId: "r" }] },
    steps: [{ id: "s1", status: "RUNNING", startedAt: at }],
  });
  it("reports computer only for a fully consistent server snapshot", () => {
    expect(observedHost(live() as unknown as RunDetail)).toBe("computer");
    const broken = live(); broken.executionAssignment.revision = 2;
    expect(observedHost(broken as unknown as RunDetail)).toBe("unknown");
  });
});

describe("launchBudget", () => {
  it("passes no budget and a valid strict budget (0 is a real limit)", () => {
    expect(launchBudget()).toBeUndefined();
    expect(launchBudget(null)).toBeUndefined();
    expect(launchBudget({ maxUsd: 2.5, maxSteps: 10 })).toEqual({ maxUsd: 2.5, maxSteps: 10 });
    expect(launchBudget({ maxUsd: 0 })).toEqual({ maxUsd: 0 });
  });
  it("rejects what the server schema would reject", () => {
    const bad = [{}, { maxUsd: -1 }, { maxUsd: NaN }, { maxUsd: Infinity }, { maxSteps: 1.5 }, { maxTokens: "9" },
      { warnRatio: 0.5 }, { apiKey: "x" }, { maxUsd: 1, hostId: "h" }];
    for (const b of bad) expect(() => launchBudget(b as never)).toThrow("Invalid launch budget");
  });
});

describe("launch authority", () => {
  it("carries no host choice and no spend authority", () => {
    expect(LAUNCH_AUTHORITY).toEqual({ hostSelectable: "computer task only", spendAuthority: "none" });
  });
  it("the POST body is input, the validated optional budget and, only when given, the approved costConsent", () => {
    const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
    const at = api.indexOf("apiFetch<Run>(`/pipelines/${pipelineId}/run`");
    expect(at).toBeGreaterThan(0);
    expect(api.slice(at, at + 300)).toContain("body: JSON.stringify({ input, budget: launchBudget(opts?.budget), ...(opts?.costConsent ? { costConsent: opts.costConsent } : {}) })");
    expect(JSON.stringify({ input: {}, budget: launchBudget(undefined) })).toBe('{"input":{}}');
  });
  it("both launch screens use the shared gate and no inline acknowledgement check", () => {
    for (const f of ["../app/(tabs)/workflows.tsx", "../app/workflows/[id].tsx"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(src).toMatch(/const blockKey = launchBlockKey\(fresh, /);
      expect(src).toMatch(/const runId = acknowledgedRunId\(run, /);
      expect(src).not.toContain('throw new Error("Invalid run acknowledgement")');
    }
  });
});

describe("parseBudgetInput (MOB-06 b)", () => {
  it("empty or blank means none", () => {
    for (const v of ["", "  ", undefined, null]) expect(parseBudgetInput(v)).toEqual({ kind: "none" });
  });
  it("accepts a strict decimal and sends it as maxUsd", () => {
    expect(parseBudgetInput("5")).toEqual({ kind: "ok", budget: { maxUsd: 5 } });
    expect(parseBudgetInput(" 12.5 ")).toEqual({ kind: "ok", budget: { maxUsd: 12.5 } });
    expect(parseBudgetInput("0,25")).toEqual({ kind: "ok", budget: { maxUsd: 0.25 } });
    expect(parseBudgetInput("0")).toEqual({ kind: "ok", budget: { maxUsd: 0 } });
    expect(parseBudgetInput("0.01")).toEqual({ kind: "ok", budget: { maxUsd: 0.01 } });
    expect(parseBudgetInput("٢٫٥")).toEqual({ kind: "ok", budget: { maxUsd: 2.5 } });
    expect(parseBudgetInput("۱۲")).toEqual({ kind: "ok", budget: { maxUsd: 12 } });
  });
  it.each(["-1", "+1", "1e3", "0x10", "1 000", "1,000.5", "1.", ".5", "1.234", "1,000", "1.000", "12345678", "abc", "5$", "NaN", "Infinity", "5\n6"])(
    "rejects %j", (v) => { expect(parseBudgetInput(v)).toEqual({ kind: "invalid" }); });
  it("rejects a non-string", () => {
    expect(parseBudgetInput(5)).toEqual({ kind: "invalid" });
    expect(parseBudgetInput({})).toEqual({ kind: "invalid" });
  });
  it("an accepted value passes the server-shape check", () => {
    const r = parseBudgetInput("3.5");
    expect(r.kind === "ok" && launchBudget(r.budget)).toEqual({ maxUsd: 3.5 });
  });
});

describe("hostLabelKey", () => {
  it("an absent run or field is unknown, never a place", () => {
    expect(hostLabelKey(null)).toBe("unknown");
    expect(hostLabelKey({ id: "r", status: "COMPLETED" } as RunDetail)).toBe("unknown");
    expect(hostLabelKey({ id: "r", status: "COMPLETED", executionHost: "computer" } as RunDetail)).toBe("unknown");
    expect(hostLabelKey({ id: "r", status: "COMPLETED", executionHost: "server" } as RunDetail)).toBe("server");
  });
  it("the computer reading ends with the assignment's lease (KOD-02 b2); server and unknown are unaffected", () => {
    const sessionId = "ae51ca13-f9cb-4230-b31c-2f52db9a8035";
    const startedAt = "2026-12-22T10:00:00.000Z";
    const onComputer = { id: "r", status: "RUNNING", executionHost: "computer", steps: [{ id: "s", status: "RUNNING", startedAt }],
      executionAssignment: { sessionId, revision: 1, runId: "r", stepId: "s", startedAt, computer: "123456abcdef", ttlMs: 2500 },
      workSessionUsage: { operation: "replace", version: "work-session-usage.v1", sessionId, revision: 1, closed: false, jobs: [{ runId: "r" }] } } as unknown as RunDetail;
    expect(hostLabelKey(onComputer)).toBe("computer");
    expect(hostLabelKey(onComputer, true)).toBe("computer");
    expect(hostLabelKey(onComputer, false)).toBe("unknown");
    expect(hostLabelKey({ id: "r", status: "COMPLETED", executionHost: "server" } as RunDetail, false)).toBe("server");
    expect(hostLabelKey(null, false)).toBe("unknown");
  });
});

describe("workflow detail wiring (MOB-06 b)", () => {
  const src = readFileSync("app/workflows/[id].tsx", "utf8");
  it("parses the budget before consent, the in-flight flag and any request, and refuses an invalid value", () => {
    const parse = src.indexOf("parseBudgetInput(budgetText)");
    expect(parse).toBeGreaterThan(0);
    expect(src.slice(parse, parse + 200)).toContain('"invalid"');
    expect(parse).toBeLessThan(src.indexOf("aiConsentAt;"));
    expect(parse).toBeLessThan(src.indexOf("triggerInFlight.current = true"));
  });
  it("sends the same parsed budget with the quote and the start", () => {
    expect(src.match(/budget \}\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(src).toContain("costConsent, budget })");
  });
});

describe("run screen mount (MOB-06 b)", () => {
  const src = readFileSync("app/runs/[id].tsx", "utf8");
  it("shows the host line and the spend-stop notice from a fresh read; ending reuses the confirmed Stop", () => {
    expect(src).toContain("{statusFresh ? <RunHostLine run={run} computerLive={hostComputerUntil > Date.now()} /> : null}");
    expect(src).toContain("{statusFresh ? <SpendStopNotice run={run} onEnd={canStop ? confirmStop : undefined} /> : null}");
  });
});
