import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, setAuthSessionAccessor } from "./api";
import { bindApprovalTap, matchesApprovalTap, readApprovalTarget } from "./approvalTarget";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
const owner = { userId: "u1", tenantId: "t1", token: "synthetic", generation: 1 };
const me = { id: owner.userId, tenant: { id: owner.tenantId } };
const row = { id: "a1", type: "SPEND", runId: "r1", status: "PENDING",
  run: { id: "r1", pipeline: { id: "p1", company: { id: "c1" } } },
  description: "Approved feed only", metadata: {}, amountUsd: "3", createdAt: "2026-01-01T00:00:00Z" };
const item = { id: row.id, type: row.type, runId: row.runId, status: row.status, tenantId: null };
const pipeline = { id: "p1", companyId: "c1", company: { id: "c1", tenantId: "t1" } };
const run = { id: "r1", pipelineId: "p1", pipeline, approvals: [item], input: "never render" };
const send = vi.fn<typeof fetch>();
const reply = (data: unknown, status = 200) => send.mockResolvedValueOnce(Response.json(data, { status }));
let tap: string | null;
const load = () => readApprovalTarget("a1", owner, api, () => matchesApprovalTap("a1", owner, tap));

beforeEach(() => {
  vi.stubGlobal("fetch", send);
  send.mockReset().mockRejectedValue(new Error("Unexpected request"));
  setAuthSessionAccessor(() => owner);
  tap = bindApprovalTap("a1", owner);
});
afterEach(() => {
  bindApprovalTap("", owner);
  setAuthSessionAccessor(null);
  vi.unstubAllGlobals();
});

it("returns only the authenticated card after matching the run and scope", async () => {
  reply(me); reply([row]); reply(run);
  expect(await load()).toEqual(row);
  expect(send.mock.calls.map(([url]) => String(url).split("/api/v1")[1])).toEqual([
    "/users/me", "/approvals?status=PENDING&limit=100", "/runs/r1",
  ]);
  for (const [, opts] of send.mock.calls) {
    expect(opts?.cache).toBe("no-store");
    expect(opts?.method ?? "GET").toBe("GET");
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer synthetic");
  }
});

it.each([{ userId: "u2" }, { tenantId: "t2" }, { generation: 2 }, { token: null }])(
  "rejects a detached tap before fetching %#", async change => {
    bindApprovalTap("a1", { ...owner, ...change });
    expect(await load()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

it.each([{ id: "other" }, { tenant: { id: "other" } }])("requires the current authenticated principal %#", async bad => {
  reply({ ...me, ...bad });
  expect(await load()).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([null, {}, { id: "r2" }, { id: "r1", pipeline: {} }, { id: "r1", pipeline: { id: "p1" } },
  { id: "r1", pipeline: { id: "p1", company: { id: "../x" } } }])(
  "rejects missing or inconsistent list scope %#", async relation => {
    reply(me); reply([{ ...row, run: relation }]);
    await expect(load()).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(2);
  });

it.each([
  { id: "r2" }, { pipelineId: "p2" }, { pipeline: { ...pipeline, id: "p2" } },
  { pipeline: { ...pipeline, companyId: "c2" } }, { pipeline: { ...pipeline, company: { id: "c2", tenantId: "t1" } } },
  { pipeline: { ...pipeline, company: { id: "c1", tenantId: "t2" } } }, { pipeline: null },
  { approvals: [] }, { approvals: [item, item] }, { approvals: [{ ...item, id: "a2" }] },
  { approvals: [{ ...item, runId: "r2" }] }, { approvals: [{ ...item, type: "INPUT" }] },
  { approvals: [{ ...item, status: "APPROVED" }] }, { approvals: [{ ...item, tenantId: "t2" }] },
])("hides a changed or unrelated run %#", async change => {
  reply(me); reply([row]); reply({ ...run, ...change });
  expect(await load()).toBeNull();
});

it.each(["EXPIRED", "system:expiry", "manual"])("distinguishes expiry from ordinary rejection %s", async mode => {
  const expired = { ...row, status: "EXPIRED" };
  reply(me); reply([]); reply([expired]);
  reply({ ...run, approvals: [{ ...item, status: mode === "EXPIRED" ? mode : "REJECTED",
    metadata: { closedBy: mode }, decidedBy: null, decidedAt: "2026-01-02T00:00:00Z" }] });
  expect(await load()).toEqual(mode === "manual" ? null : expired);
});

it.each([true, false])("discards delayed runs on superseding taps, including a return to A (%s)", async revisit => {
  reply(me); reply([row]);
  send.mockImplementationOnce(async () => {
    bindApprovalTap("a2", owner);
    if (revisit) bindApprovalTap("a1", owner);
    return Response.json(run);
  });
  expect(await load()).toBeNull();
});

it.each([403, 404])("never falls back to an unverified card after HTTP %i", async status => {
  reply(me); reply([row]); reply({}, status);
  await expect(load()).rejects.toThrow();
});
