import { describe, expect, it } from "vitest";
import {
  BADGE_MAX,
  approvalOutcome,
  decisionQueueBadge,
  decisionQueueBadgeLabel,
  shouldRefreshBadge,
} from "./decisionQueue";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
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
  it("missing type keeps the old spend-only card, so it says the generic text", () => {
    expect(k(undefined)).toEqual({ approve: "approvals.outcome.generic.yes", deny: "approvals.outcome.generic.no" });
  });
  it("unknown type: nothing to decide, so no outcome at all", () => expect(k("FUTURE_THING")).toBeNull());
});
