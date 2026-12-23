import { describe, expect, it } from "vitest";
import { boundPendingCount, listCut } from "./lockPending";

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, status: "PENDING", ...extra });
const NOW = Date.parse("2026-12-21T00:00:00Z");

describe("MOB-11 lock pending binding", () => {
  it("counts the authenticated pending list and never more than health", () => {
    expect(boundPendingCount(2, [row("a"), row("b")], NOW, false)).toBe(2);
    expect(boundPendingCount(5, [row("a"), row("b")], NOW, false)).toBe(2);
    expect(boundPendingCount(1, [row("a"), row("b")], NOW, false)).toBe(1);
    expect(boundPendingCount(0, [], NOW, false)).toBe(0);
  });
  it("drops approvals already past their expiry", () => {
    expect(boundPendingCount(2, [row("a", { expiresAt: "2026-12-20T00:00:00Z" }), row("b", { expiresAt: "2027-01-01T00:00:00Z" })], NOW, false)).toBe(1);
  });
  it.each([
    ["non-list", {}], ["null row", [null]], ["bad id", [row("../x")]], ["duplicate id", [row("a"), row("a")]],
    ["settled row in a pending list", [row("a"), { id: "b", status: "APPROVED" }]],
  ])("fails closed on %s", (_name, rows) => {
    expect(boundPendingCount(2, rows, NOW, false)).toBeNull();
  });
  it.each([undefined, -1, 1.5, "2", NaN])("fails closed on health count %s", health => {
    expect(boundPendingCount(health, [row("a")], NOW, false)).toBeNull();
  });
  it("keeps duplicate detection for expired rows and rejects a malformed expiry", () => {
    expect(boundPendingCount(2, [row("a", { expiresAt: "2026-12-20T00:00:00Z" }), row("a")], NOW, false)).toBeNull();
    expect(boundPendingCount(1, [row("a", { expiresAt: "garbage" })], NOW, false)).toBeNull();
    expect(boundPendingCount(1, [row("a", { expiresAt: 0 })], NOW, false)).toBeNull();
    expect(boundPendingCount(1, [row("a", { expiresAt: new Date(NOW).toISOString() })], NOW, false)).toBe(0);
    expect(boundPendingCount(1, [row("a", { expiresAt: null })], NOW, false)).toBe(1);
  });
  it("a list the server cut is not a count", () => {
    expect(boundPendingCount(1, [row("a")], NOW, true)).toBeNull();
    expect(boundPendingCount(0, [], NOW, true)).toBeNull();
    expect(listCut(new Headers({ "X-Result-Truncated": "true" }))).toBe(true);
    expect(listCut(new Headers())).toBe(false);
  });
  it("never reads push payload fields", () => {
    expect(boundPendingCount(1, [row("a", { count: 99, pending: 99 })], NOW, false)).toBe(1);
  });
});
