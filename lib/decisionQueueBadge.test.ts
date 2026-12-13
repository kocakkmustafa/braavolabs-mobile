import { describe, expect, it } from "vitest";
import {
  BADGE_MAX,
  approvalOutcome,
  decisionQueueBadge,
  decisionQueueBadgeLabel,
  shouldRefreshBadge,
} from "./decisionQueue";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { loadBadge, startBadgeRefresh, visibleBadge } from "./decisionQueueBadgeLoad";
import { countApprovals, INBOX_BUCKETS } from "./inboxModel";

describe("BRA-241 PR-3: decision-queue badge (pure)", () => {
  it("the flag stays off in this change", () => {
    expect(DECISION_QUEUE_V2).toBe(false);
  });

  it("adds waiting approvals and the stuck bucket; nothing waiting hides the badge", () => {
    expect(decisionQueueBadge({ waiting: 2, stuck: 3 })).toEqual({ count: 5, text: "5" });
    expect(decisionQueueBadge({ waiting: 0, stuck: 0 })).toEqual({ count: 0, text: undefined });
    expect(decisionQueueBadge({ waiting: 0, stuck: 1 })).toEqual({ count: 1, text: "1" });
  });

  it("caps the text at 99+ and never goes negative or fractional", () => {
    expect(BADGE_MAX).toBe(99);
    expect(decisionQueueBadge({ waiting: 99, stuck: 0 }).text).toBe("99");
    expect(decisionQueueBadge({ waiting: 99, stuck: 1 }).text).toBe("99+");
    expect(decisionQueueBadge({ waiting: -4, stuck: 2.9 })).toEqual({ count: 2, text: "2" });
    expect(decisionQueueBadge({ waiting: Number.NaN, stuck: 1 }).count).toBe(1);
  });

  it("server-expired approvals are not counted (the same skip the approvals tab uses)", () => {
    const groups = [{ approvals: [{ id: "a", status: "PENDING" }, { id: "b", status: "EXPIRED" }] }] as never;
    const waiting = countApprovals(groups, (a: { status?: string }) => a.status === "EXPIRED");
    expect(waiting).toBe(1);
    expect(decisionQueueBadge({ waiting, stuck: 0 }).count).toBe(1);
  });

  it("the stuck kovası is a real inbox bucket", () => {
    expect(INBOX_BUCKETS).toContain("stuck");
  });

  it("accessibility label carries the count, using the 99+ text", () => {
    expect(decisionQueueBadgeLabel({ count: 5, text: "5" })).toEqual({ key: "approvals.badgeA11y", n: "5" });
    expect(decisionQueueBadgeLabel({ count: 120, text: "99+" })).toEqual({ key: "approvals.badgeA11y", n: "99+" });
    expect(decisionQueueBadgeLabel({ count: 0, text: undefined })).toBeNull();
  });

  it("flag OFF: no request is ever planned; flag ON refreshes only with a token and an open/focused surface", () => {
    expect(shouldRefreshBadge({ v2: false, token: "t", focused: true })).toBe(false);
    expect(shouldRefreshBadge({ v2: true, token: null, focused: true })).toBe(false);
    expect(shouldRefreshBadge({ v2: true, token: "t", focused: false })).toBe(false);
    expect(shouldRefreshBadge({ v2: true, token: "t", focused: true })).toBe(true);
  });
});

describe("BRA-241 PR-4: outcome keys by approval type (pure)", () => {
  const k = (type?: string | null) => approvalOutcome({ type });
  it("spend", () => expect(k("SPEND")).toEqual({ approve: "approvals.outcome.spend.yes", deny: "approvals.outcome.spend.no" }));
  it("tool / access types share one text", () => {
    const want = { approve: "approvals.outcome.access.yes", deny: "approvals.outcome.access.no" };
    expect(k("EXTERNAL_CONTROL")).toEqual(want);
    expect(k("SANDBOX_ESCAPE")).toEqual(want);
  });
  it("handoff", () => expect(k("HANDOFF")).toEqual({ approve: "approvals.outcome.handoff.yes", deny: "approvals.outcome.handoff.no" }));
  it("agent question: only the answer outcome, no deny text", () => expect(k("INPUT")).toEqual({ approve: "approvals.outcome.answer.yes", deny: null }));
  it("missing type says the generic text", () => {
    expect(k(undefined)).toEqual({ approve: "approvals.outcome.generic.yes", deny: "approvals.outcome.generic.no" });
  });
  it("unknown type: generic text instead of null", () => {
    const g = { approve: "approvals.outcome.generic.yes", deny: "approvals.outcome.generic.no" };
    expect(k("FUTURE_THING")).toEqual(g);
    expect(k("")).toEqual(g);
  });
});

describe("BRA-241 review: lower bound when more pages exist", () => {
  it("a bucket with a next page shows N+ (lower bound), 99+ still wins", () => {
    expect(decisionQueueBadge({ waiting: 25, stuck: 0, waitingMore: true })).toEqual({ count: 25, text: "25+" });
    expect(decisionQueueBadge({ waiting: 25, stuck: 25, stuckMore: true })).toEqual({ count: 50, text: "50+" });
    expect(decisionQueueBadge({ waiting: 80, stuck: 25, waitingMore: true })).toEqual({ count: 105, text: "99+" });
    expect(decisionQueueBadge({ waiting: 3, stuck: 0, stuckMore: false })).toEqual({ count: 3, text: "3" });
  });
});

const page = (n: number, next: string | null) => ({ groups: [{ approvals: Array.from({ length: n }, (_, i) => ({ id: String(i), status: "PENDING" })) }], nextCursor: next });
const runs = (n: number, next: string | null) => ({ runs: Array.from({ length: n }), nextCursor: next });
const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("BRA-241 review: badge loader behaviour", () => {
  it("loadBadge reads one page each, skips EXPIRED and carries the next-page lower bound", async () => {
    const g = page(3, "c"); (g.groups[0].approvals[0] as { status: string }).status = "EXPIRED";
    const b = await loadBadge({ groups: async () => g as never, stuck: async () => runs(25, "n") as never });
    expect(b).toEqual({ count: 27, text: "27+" });
  });

  it("visibleBadge: another or missing token never shows a stored number", () => {
    const snap = { token: "A", badge: { count: 4, text: "4" } };
    expect(visibleBadge(snap, "A").text).toBe("4");
    expect(visibleBadge(snap, "B").text).toBeUndefined();
    expect(visibleBadge(snap, null).text).toBeUndefined();
    expect(visibleBadge(null, "A").text).toBeUndefined();
  });

  it("a late answer after cancel (drawer closed / unmounted) is dropped", async () => {
    const d = deferred<never>(); const applied: unknown[] = [];
    const cancel = startBadgeRefresh("A", { groups: () => d.promise, stuck: async () => runs(0, null) as never }, (s) => applied.push(s));
    cancel(); d.resolve(page(2, null) as never); await tick();
    expect(applied).toEqual([]);
  });

  it("token change: the old token's late answer cannot land, the new one does", async () => {
    const a = deferred<never>(); const applied: Array<{ token: string; badge: { text?: string } }> = [];
    const cancelA = startBadgeRefresh("A", { groups: () => a.promise, stuck: async () => runs(0, null) as never }, (s) => applied.push(s));
    cancelA();
    startBadgeRefresh("B", { groups: async () => page(1, null) as never, stuck: async () => runs(0, null) as never }, (s) => applied.push(s));
    await tick(); a.resolve(page(9, null) as never); await tick();
    expect(applied.map((x) => [x.token, x.badge.text])).toEqual([["B", "1"]]);
  });

  it("a failed read applies nothing, so the last number stays", async () => {
    const applied: unknown[] = [];
    startBadgeRefresh("A", { groups: async () => { throw new Error("net"); }, stuck: async () => runs(0, null) as never }, (s) => applied.push(s));
    await tick();
    expect(applied).toEqual([]);
  });
});
