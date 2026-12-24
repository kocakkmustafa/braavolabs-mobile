import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Pipeline, RunDetail } from "./api";
import { CODE_TASK_AUTHORITY, planCodeTask, shortComputerId, verifyObservedMachine, type CodeTaskInput } from "./codeTaskDispatch";

const A = "11111111-2222-4333-8444-aaaaaaaaaaaa";
const B = "11111111-2222-4333-8444-bbbbbbbbbbbb";
const pipe = (o: Partial<Pipeline> = {}) =>
  ({ id: "p1", companyId: "c1", company: { status: "ACTIVE" }, name: "t", description: null, steps: [], createdAt: "", ...o }) as Pipeline;
const base = (o: Partial<CodeTaskInput> = {}): CodeTaskInput => ({
  fresh: pipe(), scope: { pipelineId: "p1", companyId: "c1" },
  computers: [{ computerId: A, label: "Studio Mac", revoked: false }, { computerId: B, label: "Laptop", revoked: false }],
  targetId: A, acknowledgedShortId: "aaaaaaaaaaaa", ...o,
});

describe("planCodeTask", () => {
  it("admits one listed, acknowledged computer", () => {
    expect(planCodeTask(base())).toEqual({ ok: true, computerId: A, label: "Studio Mac", shortId: "aaaaaaaaaaaa" });
  });
  it("blocks on company scope first", () => {
    expect(planCodeTask(base({ fresh: pipe({ company: { status: "PAUSED" } }) }))).toEqual({
      ok: false, block: { reason: "scope", key: "workflowDetail.companyPaused" } });
    expect(planCodeTask(base({ fresh: null }))).toMatchObject({ ok: false, block: { reason: "scope" } });
  });
  it("refuses with no server list", () => {
    for (const computers of [null, undefined, []]) expect(planCodeTask(base({ computers }))).toEqual({ ok: false, block: "no_computers" });
  });
  it("refuses a missing, malformed, unlisted, revoked or ambiguous target", () => {
    expect(planCodeTask(base({ targetId: null }))).toEqual({ ok: false, block: "no_target" });
    expect(planCodeTask(base({ targetId: "my-mac" }))).toEqual({ ok: false, block: "target_malformed" });
    expect(planCodeTask(base({ targetId: "22222222-2222-4333-8444-cccccccccccc" }))).toEqual({ ok: false, block: "target_unlisted" });
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "x", revoked: true }] }))).toEqual({ ok: false, block: "target_revoked" });
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "x", revoked: "no" as unknown as boolean }] }))).toEqual({ ok: false, block: "target_revoked" });
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "x", revoked: false }, { computerId: A, label: "y", revoked: false }] }))).toEqual({ ok: false, block: "target_ambiguous" });
    const clash = "99999999-2222-4333-8444-aaaaaaaaaaaa";
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "x", revoked: false }, { computerId: clash, label: "y", revoked: false }] }))).toEqual({ ok: false, block: "target_ambiguous" });
    const upper = "99999999-2222-4333-8444-AAAAAAAAAAAA";
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "x", revoked: false }, { computerId: upper, label: "y", revoked: false }] }))).toEqual({ ok: false, block: "target_ambiguous" });
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "x" }] }))).toEqual({ ok: false, block: "target_revoked" });
    expect(planCodeTask(base({ targetId: A.toUpperCase() }))).toEqual({ ok: false, block: "target_malformed" });
    expect(planCodeTask(null as unknown as CodeTaskInput)).toMatchObject({ ok: false });
  });
  it("needs the user to confirm this machine's short id", () => {
    expect(planCodeTask(base({ acknowledgedShortId: null }))).toEqual({ ok: false, block: "not_acknowledged" });
    expect(planCodeTask(base({ acknowledgedShortId: "bbbbbbbbbbbb" }))).toEqual({ ok: false, block: "not_acknowledged" });
  });
  it("cleans the label for display", () => {
    const r = planCodeTask(base({ computers: [{ computerId: A, label: "Mac\u202e\n\u200bPro  x", revoked: false }] }));
    expect(r).toMatchObject({ ok: true, label: "Mac Pro x" });
  });
  it("refuses a name that shows nothing or passes for an id, before it looks at the confirmation", () => {
    const named = (label: string) => planCodeTask(base({ acknowledgedShortId: null, computers: [{ computerId: A, label, revoked: false }] }));
    for (const label of ["ㅤ", "⠀", "---", "bbbbbbbbbbbb", "Studio Mac, ID BBBB-bbbb bbbb", "ｂ".repeat(12), "bbbbbb️bbbbbb", "а".repeat(12),
      // An id behind a date, a year, an address or a time, also spaced out or right after another match.
      "Backup 2024-12-22 1234abcd5678", "PC 2026 12345678abcd", "2026 12 3456 78abcd90ef12", "10.0.0.1 aaaa bbbb cccc", "12:34:56:ab:cd:ef", "ab:cd:12:34:ef:56", "12:34 56ab cdef", "1.2.3.4 abcdef12", "١٢٣٤٥٦abcdef", "१२३४५६७८९०१२", "15:30 1234-abcd-5678",
      "2024-12-221234abcd5678", "x1 1234abcd5678", "123456789012"]) {
      expect(named(label), label).toEqual({ ok: false, block: "target_malformed" });
    }
    for (const label of ["Studio Mac", "MacBook Pro 2024", "Office 192.168.1.100", "Backup 2026-12-22 15:30", "研究室のMac", "حاسوب المكتب",
      "Ada 192.168.1.10", "Cafe 2024-12-22", "Cafe 22.12.2024", "Dad 12/22/2024", "Bea 2024-12-22 15:30:10", "Ada 10.0.0.1 2024-12-22"]) expect(named(label), label).toEqual({ ok: false, block: "not_acknowledged" });
  });
  it("refuses an empty label", () => {
    expect(planCodeTask(base({ computers: [{ computerId: A, label: "  \u200b\u202e ", revoked: false }] }))).toEqual({ ok: false, block: "target_malformed" });
  });
});

const SESSION = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const started = "2026-12-20T15:00:00.000Z";
const detail = (o: Record<string, unknown> = {}) => ({
  id: "r1", status: "RUNNING", executionHost: "computer",
  executionAssignment: { runId: "r1", stepId: "s1", startedAt: started, sessionId: SESSION, revision: 1, computer: "aaaaaaaaaaaa", ttlMs: 9000 },
  workSessionUsage: { version: "work-session-usage.v1", operation: "replace", closed: false, sessionId: SESSION, revision: 1, jobs: [{ runId: "r1" }] },
  steps: [{ id: "s1", status: "RUNNING", startedAt: started }], ...o,
}) as unknown as RunDetail;

describe("verifyObservedMachine", () => {
  it("matches only the chosen computer", () => {
    expect(verifyObservedMachine(detail(), A, "r1")).toBe("match");
    expect(verifyObservedMachine(detail(), A, "r2")).toBe("other_computer");
    expect(verifyObservedMachine(detail(), B, "r1")).toBe("other_computer");
  });
  it("never counts a server run or an unproven computer claim as a match", () => {
    expect(verifyObservedMachine(detail({ executionHost: "server", executionAssignment: undefined }), A, "r1")).toBe("wrong_host");
    expect(verifyObservedMachine(detail({ workSessionUsage: undefined }), A, "r1")).toBe("unproven");
    expect(verifyObservedMachine(detail({ status: "PENDING", workSessionUsage: undefined }), A, "r1")).toBe("pending");
  });
  it("waits when nothing is observed yet", () => {
    expect(verifyObservedMachine(detail({ status: "PENDING", executionHost: "unknown", executionAssignment: undefined }), A, "r1")).toBe("pending");
  });
  it("rejects a malformed target", () => {
    expect(verifyObservedMachine(detail(), "x", "r1")).toBe("other_computer");
  });
});

describe("misc", () => {
  it("short ids and authority are pinned", () => {
    expect(shortComputerId(A)).toBe("aaaaaaaaaaaa");
    expect(shortComputerId("nope")).toBeNull();
    expect(CODE_TASK_AUTHORITY).toMatchObject({ spendAuthority: "none", grantAfterDispatch: true });
  });
  it("makes no network call", () => {
    expect(readFileSync(new URL("./codeTaskDispatch.ts", import.meta.url), "utf8")).not.toMatch(/fetch\(|apiFetch|api\./);
  });
});
