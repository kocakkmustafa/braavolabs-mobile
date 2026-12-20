import { describe, expect, it } from "vitest";
import { boundPendingCount } from "./lockPending";

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, status: "PENDING", ...extra });
const NOW = Date.parse("2026-12-21T00:00:00Z");

describe("MOB-11 lock pending binding", () => {
  it("counts the authenticated pending list and never more than health", () => {
    expect(boundPendingCount(2, [row("a"), row("b")], NOW)).toBe(2);
    expect(boundPendingCount(5, [row("a"), row("b")], NOW)).toBe(2);
    expect(boundPendingCount(1, [row("a"), row("b")], NOW)).toBe(1);
    expect(boundPendingCount(0, [], NOW)).toBe(0);
  });
  it("drops approvals already past their expiry", () => {
    expect(boundPendingCount(2, [row("a", { expiresAt: "2026-12-20T00:00:00Z" }), row("b", { expiresAt: "2027-01-01T00:00:00Z" })], NOW)).toBe(1);
  });
  it.each([
    ["non-list", {}], ["null row", [null]], ["bad id", [row("../x")]], ["duplicate id", [row("a"), row("a")]],
    ["settled row in a pending list", [row("a"), { id: "b", status: "APPROVED" }]],
  ])("fails closed on %s", (_name, rows) => {
    expect(boundPendingCount(2, rows, NOW)).toBeNull();
  });
  it.each([undefined, -1, 1.5, "2", NaN])("fails closed on health count %s", health => {
    expect(boundPendingCount(health, [row("a")], NOW)).toBeNull();
  });
  it("never reads push payload fields", () => {
    expect(boundPendingCount(1, [row("a", { count: 99, pending: 99 })], NOW)).toBe(1);
  });
});
