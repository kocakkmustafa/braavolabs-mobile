import { describe, expect, it, vi } from "vitest";
import * as decisionQueue from "./decisionQueue";
import * as inboxModel from "./inboxModel";
import { hookRuntime, loadModule } from "./decisionQueue-hook-harness";

// BRA-241 PR-3: the REAL source of lib/useDecisionQueueBadge.ts and lib/decisionQueueBadgeLoad.ts is compiled and run
// with a controlled hook runtime. The flag value is a replacement module given only here; the constant in
// decisionQueueConfig.ts is not touched. Source-level evidence, not React Native mounting.

type Mutate = (code: string) => string;
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const approvals = (statuses: string[], nextCursor: string | null = null) => ({
  groups: [{ approvals: statuses.map((status, i) => ({ id: `a${i}`, status })) }], nextCursor,
});
const runs = (n: number, nextCursor: string | null = null) => ({ runs: Array.from({ length: n }, (_, i) => ({ id: `r${i}` })), nextCursor });

function setup(flag: boolean, mutate: { hook?: Mutate; load?: Mutate } = {}) {
  const api = { inboxApprovalGroups: vi.fn(), inboxRuns: vi.fn() };
  const rt = hookRuntime();
  const load = loadModule("lib/decisionQueueBadgeLoad.ts", { "./inboxModel": inboxModel, "./decisionQueue": decisionQueue }, mutate.load);
  const hook = loadModule("lib/useDecisionQueueBadge.ts", {
    react: rt.react, "./api": { api }, "./decisionQueueConfig": { DECISION_QUEUE_V2: flag },
    "./decisionQueue": decisionQueue, "./decisionQueueBadgeLoad": load,
  }, mutate.hook);
  const render = (token: string | null, focused: boolean) => { rt.begin(); return hook.useDecisionQueueBadge(token, focused) as { count: number; text: string | undefined }; };
  return { api, render };
}

const THREE_ONE_EXPIRED = () => approvals(["PENDING", "EXPIRED", "PENDING"]);

async function flagOffScenario(m: { hook?: Mutate }) {
  const s = setup(false, m);
  s.api.inboxApprovalGroups.mockResolvedValue(THREE_ONE_EXPIRED());
  s.api.inboxRuns.mockResolvedValue(runs(2));
  s.render("tok", true); await settle();
  const badge = s.render("tok", true);
  return { groupCalls: s.api.inboxApprovalGroups.mock.calls.length, runCalls: s.api.inboxRuns.mock.calls.length, badge };
}

async function flagOnScenario(m: { load?: Mutate }, next: string | null = null) {
  const s = setup(true, m);
  s.api.inboxApprovalGroups.mockResolvedValue({ ...THREE_ONE_EXPIRED(), nextCursor: next });
  s.api.inboxRuns.mockResolvedValue(runs(2));
  s.render("tok", true); await settle();
  return { badge: s.render("tok", true), s };
}

async function tokenScenario(m: { hook?: Mutate; load?: Mutate }) {
  const s = setup(true, m);
  s.api.inboxApprovalGroups.mockResolvedValue(THREE_ONE_EXPIRED());
  s.api.inboxRuns.mockResolvedValue(runs(2));
  s.render("tokA", true); await settle();
  const own = s.render("tokA", true);
  s.api.inboxApprovalGroups.mockReturnValue(new Promise(() => {})); // the new token's answer never arrives
  const other = s.render("tokB", true);
  return { own, other };
}

describe("useDecisionQueueBadge bound to the flag gate and EXPIRED exclusion", () => {
  it("a) flag OFF: focused with a token never calls the API and shows no badge", async () => {
    const r = await flagOffScenario({});
    expect(r.groupCalls).toBe(0);
    expect(r.runCalls).toBe(0);
    expect(r.badge).toEqual({ count: 0, text: undefined });
  });

  it("b) flag ON + focus: reads approvals and the stuck bucket; EXPIRED is not counted (3 approvals, 1 EXPIRED, 2 stuck = 4)", async () => {
    const { badge, s } = await flagOnScenario({});
    expect(s.api.inboxApprovalGroups).toHaveBeenCalledWith("tok", null);
    expect(s.api.inboxRuns).toHaveBeenCalledWith("tok", "stuck");
    expect(s.api.inboxApprovalGroups).toHaveBeenCalledTimes(1);
    expect(s.api.inboxRuns).toHaveBeenCalledTimes(1);
    expect(badge).toEqual({ count: 4, text: "4" });
  });

  it("b) a next page turns the text into a lower bound", async () => {
    const { badge } = await flagOnScenario({}, "cursor-2");
    expect(badge).toEqual({ count: 4, text: "4+" });
  });

  it("c) flag ON, not focused: no request and no badge", async () => {
    const s = setup(true);
    s.api.inboxApprovalGroups.mockResolvedValue(THREE_ONE_EXPIRED());
    s.api.inboxRuns.mockResolvedValue(runs(2));
    s.render("tok", false); await settle();
    expect(s.render("tok", false)).toEqual({ count: 0, text: undefined });
    expect(s.api.inboxApprovalGroups).not.toHaveBeenCalled();
    expect(s.api.inboxRuns).not.toHaveBeenCalled();
  });

  it("c) flag ON, no token: no request", async () => {
    const s = setup(true);
    s.render(null, true); await settle();
    expect(s.api.inboxApprovalGroups).not.toHaveBeenCalled();
  });

  it("c) a changed token never shows the old token's number", async () => {
    const r = await tokenScenario({});
    expect(r.own).toEqual({ count: 4, text: "4" });
    expect(r.other).toEqual({ count: 0, text: undefined });
  });
});

describe("red proof: the same scenarios fail on a broken compiled copy (source files untouched)", () => {
  it("opening the flag gate in the compiled hook makes scenario a) call the API", async () => {
    const r = await flagOffScenario({ hook: (c) => c.replaceAll("decisionQueueConfig_1.DECISION_QUEUE_V2", "true") });
    expect(r.groupCalls).toBeGreaterThan(0);
    expect(r.badge.text).toBe("4");
  });

  it("dropping the EXPIRED skip in the compiled loader makes scenario b) count 5", async () => {
    const { badge } = await flagOnScenario({ load: (c) => c.replace('a.status === "EXPIRED"', "false") });
    expect(badge.count).toBe(5);
  });

  it("dropping the token match in the compiled loader shows the old number under a new token", async () => {
    const r = await tokenScenario({ load: (c) => c.replace("snap.token === token", "true") });
    expect(r.other.text).toBe("4");
  });
});
