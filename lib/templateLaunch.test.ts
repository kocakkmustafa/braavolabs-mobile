import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Pipeline, Run, RunDetail } from "./api";
import { acknowledgedRunId, LAUNCH_AUTHORITY, launchBlockKey, observedHost } from "./templateLaunch";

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
  });
  it("throws on a missing, malformed or foreign acknowledgement", () => {
    const bad = [null, undefined, run({ id: "" }), run({ id: "a/b" }), run({ id: "x".repeat(65) }),
      run({ pipelineId: "p2" }), run({ companyId: "c2" }), { id: 5 } as unknown as Run];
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

describe("launch authority", () => {
  it("carries no host choice and no spend authority", () => {
    expect(LAUNCH_AUTHORITY).toEqual({
      hostSelectable: false,
      spendAuthority: "none",
      platformKeySpend: "off",
      customerBudget: "optional-server-enforced",
    });
  });
  it("triggerRun still sends only `input` (no host, budget or key field)", () => {
    const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
    const at = api.indexOf("apiFetch<Run>(`/pipelines/${pipelineId}/run`");
    expect(at).toBeGreaterThan(0);
    expect(api.slice(at, at + 220)).toContain("body: JSON.stringify({ input })");
  });
  it("both launch screens use the shared gate and no inline acknowledgement check", () => {
    for (const f of ["../app/(tabs)/workflows.tsx", "../app/workflows/[id].tsx"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(src).toContain("launchBlockKey(fresh");
      expect(src).toContain("acknowledgedRunId(run");
      expect(src).not.toContain('throw new Error("Invalid run acknowledgement")');
    }
  });
});
