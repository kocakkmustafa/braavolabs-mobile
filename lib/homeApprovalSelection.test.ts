import { describe, expect, it } from "vitest";
import { approvalActionLabel, homeApprovalCards, homeCardMode, homeDecideErrorKey } from "./decisionQueue";

// BRA-320 / BRA-322: pure model behind the home "Waiting for you" cards.
const NOW = Date.parse("2026-12-13T12:00:00Z");
const PAST = "2026-12-13T11:00:00Z";
const FUTURE = "2026-12-13T18:00:00Z";
const mk = (id: string, type?: string, extra: Record<string, unknown> = {}) => ({ id, type, ...extra });
const ids = (list: { approval: { id: string } }[]) => list.map((c) => c.approval.id);

describe("homeApprovalCards", () => {
  it("empty list gives empty result", () => {
    expect(homeApprovalCards([], NOW)).toEqual([]);
  });

  it("takes at most 3 by default and honours a custom limit", () => {
    const list = ["a", "b", "c", "d", "e"].map((id) => mk(id, "SPEND"));
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["a", "b", "c"]);
    expect(ids(homeApprovalCards(list, NOW, 2))).toEqual(["a", "b"]);
  });

  it("an actionable (decide/answer) approval is not pushed out by earlier unknown types", () => {
    const list = [mk("u1", "FUTURE_KIND"), mk("u2", "FUTURE_KIND"), mk("u3", "FUTURE_KIND"), mk("q", "INPUT"), mk("s", "SPEND")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["q", "s", "u1"]);
  });

  it("decide and answer keep their server order among themselves (stable)", () => {
    const list = [mk("s1", "SPEND"), mk("q1", "INPUT"), mk("s2", "HANDOFF")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["s1", "q1", "s2"]);
  });

  it("expired approvals (past expiresAt or status EXPIRED) go last, after unknown types", () => {
    const list = [
      mk("x1", "SPEND", { expiresAt: PAST }),
      mk("x2", "SPEND", { status: "EXPIRED" }),
      mk("u", "FUTURE_KIND"),
      mk("live", "SPEND", { expiresAt: FUTURE }),
    ];
    const out = homeApprovalCards(list, NOW);
    expect(ids(out)).toEqual(["live", "u", "x1"]);
    expect(out.map((c) => c.expired)).toEqual([false, false, true]);
  });

  it("an expired approval never takes a slot from a live one", () => {
    const list = [mk("x", "SPEND", { expiresAt: PAST }), mk("a", "SPEND"), mk("b", "SPEND"), mk("c", "SPEND")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["a", "b", "c"]);
  });

  it("with expiry handling off (flag off) nothing is treated as expired", () => {
    const list = [mk("x", "SPEND", { expiresAt: PAST }), mk("a", "SPEND")];
    const out = homeApprovalCards(list, NOW, 3, false);
    expect(ids(out)).toEqual(["x", "a"]);
    expect(out.every((c) => !c.expired)).toBe(true);
  });

  it("carries the card kind; untyped is decide, unknown is open", () => {
    const out = homeApprovalCards([mk("a"), mk("b", "INPUT"), mk("c", "NOPE")], NOW);
    expect(out.map((c) => c.kind)).toEqual(["decide", "answer", "open"]);
  });
});

describe("homeCardMode (what buttons a card draws)", () => {
  it("expired never offers Approve / Deny / Answer, only open", () => {
    expect(homeCardMode("decide", true)).toBe("open");
    expect(homeCardMode("answer", true)).toBe("open");
    expect(homeCardMode("open", true)).toBe("open");
  });
  it("live cards keep their kind", () => {
    expect(homeCardMode("decide", false)).toBe("decide");
    expect(homeCardMode("answer", false)).toBe("answer");
    expect(homeCardMode("open", false)).toBe("open");
  });
});

describe("homeDecideErrorKey (409 text translation)", () => {
  const err = (status: number, message: string) => ({ status, message });
  it.each([
    ["Approval expired", "approvals.err.expired"],
    ["Approval already decided", "approvals.err.decided"],
    ["Approval was just decided by another admin", "approvals.err.decided"],
    ["Approval was closed by the system (the run was stopped or the approval expired)", "approvals.err.closed"],
    ["Run was stopped; the takeover was not started", "approvals.err.runStopped"],
  ])("%s", (message, key) => {
    expect(homeDecideErrorKey(err(409, message), true)).toBe(key);
  });
  it("unknown 409, other status, non-error give null (caller falls back to dashboard.decideFailed)", () => {
    expect(homeDecideErrorKey(err(409, "Something new"), true)).toBeNull();
    expect(homeDecideErrorKey(err(500, "Approval expired"), true)).toBeNull();
    expect(homeDecideErrorKey(null, true)).toBeNull();
  });
  it("flag off keeps the server's own text", () => {
    expect(homeDecideErrorKey(err(409, "Approval expired"), false)).toBeNull();
  });
});

describe("approvalActionLabel", () => {
  it("joins action and approval title", () => {
    expect(approvalActionLabel("Approve", "Buy domain")).toBe("Approve: Buy domain");
  });
  it("trims and falls back to the action alone for an empty title", () => {
    expect(approvalActionLabel("Approve", "  Buy domain ")).toBe("Approve: Buy domain");
    expect(approvalActionLabel("Approve", "")).toBe("Approve");
    expect(approvalActionLabel("Approve", null)).toBe("Approve");
  });
});
