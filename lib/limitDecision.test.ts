import { describe, expect, it } from "vitest";
import {
  approve, checkRaiseFresh, consume, fingerprint, parseUsdInput, planRaise, planStop, raiseAcknowledged,
  MAX_LIMIT_USD,
} from "./limitDecision";
import type { BudgetView } from "./modelAuthority";

const b = (limitUsd: number | null, spentUsd: number | null, state: BudgetView["state"] = "over"): BudgetView => ({ state, limitUsd, spentUsd });

describe("parseUsdInput", () => {
  it("accepts whole and cent amounts, comma or dot", () => {
    expect(parseUsdInput("20")).toBe(20);
    expect(parseUsdInput(" 12,5 ")).toBe(12.5);
    expect(parseUsdInput("0.05")).toBe(0.05);
    expect(parseUsdInput("٢٠٫٥")).toBe(20.5);
    expect(parseUsdInput("0")).toBe(0);
  });
  it("rejects everything else", () => {
    for (const x of ["", "-5", "1e3", "1.234", "abc", "1 000", "$5", "1.", ".5", "12345678", "0x10"]) expect(parseUsdInput(x)).toBeNull();
  });
});

describe("planRaise (limit check)", () => {
  it("accepts a bounded raise above both limit and spend", () => {
    expect(planRaise("c1", b(10, 10), 25)).toEqual({ ok: true, plan: { kind: "raise", companyId: "c1", fromUsd: 10, spentUsd: 10, toUsd: 25 } });
  });
  it("fails closed when the budget is unreadable", () => {
    expect(planRaise("c1", null, 25)).toEqual({ ok: false, reason: "unreadable" });
    expect(planRaise("c1", b(10, null), 25)).toEqual({ ok: false, reason: "unreadable" });
    expect(planRaise("", b(10, 10), 25)).toEqual({ ok: false, reason: "unreadable" });
  });
  it("has nothing to raise when no limit is set", () => {
    expect(planRaise("c1", b(null, 3, "none"), 25)).toEqual({ ok: false, reason: "no-limit" });
  });
  it("refuses invalid, equal, lower, below-spend and above-maximum limits", () => {
    expect(planRaise("c1", b(10, 10), null)).toEqual({ ok: false, reason: "invalid-amount" });
    for (const x of [NaN, Infinity, -5]) expect(planRaise("c1", b(10, 10), x)).toEqual({ ok: false, reason: "invalid-amount" });
    expect(planRaise("c1", b(10, 10), parseUsdInput("0"))).toEqual({ ok: false, reason: "invalid-amount" });
    expect(planRaise("c1", b(10, 10), 0)).toEqual({ ok: false, reason: "invalid-amount" });
    expect(planRaise("c1", b(10, 10), 10.005)).toEqual({ ok: false, reason: "invalid-amount" });
    expect(planRaise("c1", b(10, 10), 10)).toEqual({ ok: false, reason: "not-higher" });
    expect(planRaise("c1", b(10, 10), 5)).toEqual({ ok: false, reason: "not-higher" });
    expect(planRaise("c1", b(10, 40), 20)).toEqual({ ok: false, reason: "below-spent" });
    expect(planRaise("c1", b(10, 40), 40)).toEqual({ ok: false, reason: "below-spent" });
    expect(planRaise("c1", b(10, 10), MAX_LIMIT_USD + 1)).toEqual({ ok: false, reason: "too-high" });
    expect(planRaise("c1", b(10, 10), MAX_LIMIT_USD).ok).toBe(true);
  });
  it("a limit of 0 (paid calls off) can be raised explicitly", () => {
    expect(planRaise("c1", b(0, 0, "ok"), 5).ok).toBe(true);
  });
});

describe("separate approvals", () => {
  const raise = planRaise("c1", b(10, 10), 25);
  if (!raise.ok) throw new Error("setup");
  const stop = planStop({ id: "r1", status: "RUNNING" })!;
  it("a raise approval never authorizes a stop, and a stop approval never authorizes a raise", () => {
    expect(consume(approve(raise.plan), stop)).toBe(false);
    expect(consume(approve(stop), raise.plan)).toBe(false);
  });
  it("authorizes only the exact amounts, once", () => {
    const a = approve(raise.plan);
    const other = planRaise("c1", b(10, 10), 26);
    if (!other.ok) throw new Error("setup");
    expect(consume(a, other.plan)).toBe(false);
    expect(consume(a, { ...raise.plan, companyId: "c2" })).toBe(false);
    expect(consume(a, raise.plan)).toBe(true);
    expect(consume(a, raise.plan)).toBe(false);
    expect(consume(null, raise.plan)).toBe(false);
  });
  it("fingerprints differ by kind", () => {
    expect(fingerprint(raise.plan)).not.toBe(fingerprint(stop));
  });
  it("only a stoppable run has a stop plan", () => {
    expect(planStop({ id: "r1", status: "COMPLETED" })).toBeNull();
    expect(planStop({ id: "r1", status: "SOMETHING_NEW" })).toBeNull();
    expect(planStop(null)).toBeNull();
    expect(planStop({ id: "r1", status: "WAITING_APPROVAL" })).not.toBeNull();
  });
});

describe("fresh checks before commit", () => {
  const plan = { kind: "raise" as const, companyId: "c1", fromUsd: 10, spentUsd: 10, toUsd: 25 };
  it("raise: ok when the limit is unchanged and the new limit is above spend (spend may have moved)", () => {
    expect(checkRaiseFresh(plan, b(10, 12))).toBe("ok");
  });
  it("raise: unreadable, changed limit and below-spend all stop", () => {
    expect(checkRaiseFresh(plan, null)).toBe("unreadable");
    expect(checkRaiseFresh(plan, b(null, 1, "none"))).toBe("unreadable");
    expect(checkRaiseFresh(plan, b(20, 12))).toBe("limit-changed");
    expect(checkRaiseFresh(plan, b(10, 25))).toBe("below-spent");
  });
  it("acknowledgement must echo exactly the approved limit", () => {
    expect(raiseAcknowledged({ success: true, monthlyBudgetUsd: 25 }, plan)).toBe(true);
    expect(raiseAcknowledged({ success: true, monthlyBudgetUsd: 24.99 }, plan)).toBe(false);
    expect(raiseAcknowledged({ success: true, monthlyBudgetUsd: null }, plan)).toBe(false);
    expect(raiseAcknowledged({ success: false, monthlyBudgetUsd: 25 }, plan)).toBe(false);
    expect(raiseAcknowledged(null, plan)).toBe(false);
  });
});
