import { describe, expect, it } from "vitest";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { approvalExpiry, decideFailureKey, decideFailureKind, expiryLabel, remainingTime } from "./decisionQueue";

// BRA-241 PR-2: show when a waiting approval will be rejected automatically, and turn the
// server's 409 answers into one clear, localized message. Both sit behind DECISION_QUEUE_V2.
const NOW = Date.parse("2026-12-05T12:00:00Z");

describe("DECISION_QUEUE_V2", () => {
  it("is off in the shipped build (opening it is a separate decision)", () => {
    expect(DECISION_QUEUE_V2).toBe(false);
  });
});

describe("approvalExpiry", () => {
  it("no expiresAt: nothing to show (legacy rows have NULL; the server auto-reject still applies)", () => {
    expect(approvalExpiry({ expiresAt: null }, NOW)).toEqual({ kind: "none" });
    expect(approvalExpiry({}, NOW)).toEqual({ kind: "none" });
  });

  it("an unreadable expiresAt shows nothing instead of a wrong time", () => {
    expect(approvalExpiry({ expiresAt: "not-a-date" }, NOW)).toEqual({ kind: "none" });
    expect(approvalExpiry({ expiresAt: "" }, NOW)).toEqual({ kind: "none" });
  });

  it("a future expiresAt is active", () => {
    expect(approvalExpiry({ expiresAt: "2026-12-05T16:00:00Z" }, NOW)).toEqual({ kind: "active", expiresAt: "2026-12-05T16:00:00Z" });
  });

  it("a past or exactly-now expiresAt is expired (the server rejects the decision with 409)", () => {
    expect(approvalExpiry({ expiresAt: "2026-12-05T11:59:59Z" }, NOW)).toEqual({ kind: "expired" });
    expect(approvalExpiry({ expiresAt: "2026-12-05T12:00:00Z" }, NOW)).toEqual({ kind: "expired" });
  });

  it("status EXPIRED is expired whatever the clock says", () => {
    expect(approvalExpiry({ status: "EXPIRED", expiresAt: "2099-01-01T00:00:00Z" }, NOW)).toEqual({ kind: "expired" });
    expect(approvalExpiry({ status: "EXPIRED" }, NOW)).toEqual({ kind: "expired" });
  });
});

describe("decideFailureKind (platform approval/router.ts AppError messages)", () => {
  const err = (status: number, message: string) => Object.assign(new Error(message), { status });

  it.each([
    [409, "Approval expired", "expired"],
    [409, "Approval already decided", "decided"],
    [409, "Approval was just decided by another admin", "decided"],
    [409, "Approval was closed by the system (the run was stopped or the approval expired)", "closed"],
    [409, "Run was stopped; the takeover was not started", "run_stopped"],
  ] as const)("%s %j is %s", (status, message, kind) => {
    expect(decideFailureKind(err(status, message))).toBe(kind);
  });

  it("matches case-insensitively and ignores surrounding space", () => {
    expect(decideFailureKind(err(409, "  approval EXPIRED "))).toBe("expired");
  });

  it("other statuses, unknown messages and non-errors are 'other'", () => {
    expect(decideFailureKind(err(404, "Approval not found"))).toBe("other");
    expect(decideFailureKind(err(500, "Approval expired"))).toBe("other");
    expect(decideFailureKind(err(409, "Something new"))).toBe("other");
    expect(decideFailureKind(null)).toBe("other");
    expect(decideFailureKind("Approval expired")).toBe("other");
    expect(decideFailureKind({ status: 409 })).toBe("other");
  });
});

describe("remainingTime (rounds down so the screen never promises more time than is left; the time.in* keys take {n})", () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString();
  const MIN = 60_000, HOUR = 3_600_000;

  it("under an hour counts minutes, at least one", () => {
    expect(remainingTime(at(10 * 1000), NOW)).toEqual({ unit: "minutes", n: 1 });
    expect(remainingTime(at(59 * MIN + 59_000), NOW)).toEqual({ unit: "minutes", n: 59 });
    expect(remainingTime(at(MIN), NOW)).toEqual({ unit: "minutes", n: 1 });
  });

  it("from an hour up to two days counts whole hours", () => {
    expect(remainingTime(at(HOUR), NOW)).toEqual({ unit: "hours", n: 1 });
    expect(remainingTime(at(3 * HOUR + 59 * MIN), NOW)).toEqual({ unit: "hours", n: 3 });
    expect(remainingTime(at(47 * HOUR), NOW)).toEqual({ unit: "hours", n: 47 });
  });

  it("two days and more counts days", () => {
    expect(remainingTime(at(48 * HOUR), NOW)).toEqual({ unit: "days", n: 2 });
    expect(remainingTime(at(100 * HOUR), NOW)).toEqual({ unit: "days", n: 4 });
  });

  it("nothing left or unreadable gives null (the card shows no countdown)", () => {
    expect(remainingTime(at(0), NOW)).toBeNull();
    expect(remainingTime(at(-5 * MIN), NOW)).toBeNull();
    expect(remainingTime("nope", NOW)).toBeNull();
  });
});

describe("expiryLabel (what the card says; the screen only translates it)", () => {
  const active = (ms: number) => ({ kind: "active", expiresAt: new Date(NOW + ms).toISOString() }) as const;

  it("expired says so", () => {
    expect(expiryLabel({ kind: "expired" }, NOW)).toEqual({ key: "approvals.expired" });
  });

  it("active names the remaining time with the shared time.in* key", () => {
    expect(expiryLabel(active(5 * 60_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inMinutes", n: 5 });
    expect(expiryLabel(active(4 * 3_600_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inHours", n: 4 });
    expect(expiryLabel(active(72 * 3_600_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inDays", n: 3 });
  });

  it("none says nothing; an active row whose time just ran out says nothing until the next refresh", () => {
    expect(expiryLabel({ kind: "none" }, NOW)).toBeNull();
    expect(expiryLabel({ kind: "active", expiresAt: new Date(NOW - 1000).toISOString() }, NOW)).toBeNull();
  });
});

describe("decideFailureKey (409 kind -> i18n key; 'other' keeps the server text)", () => {
  it("maps every known kind to its own key", () => {
    expect(decideFailureKey("expired")).toBe("approvals.err.expired");
    expect(decideFailureKey("decided")).toBe("approvals.err.decided");
    expect(decideFailureKey("closed")).toBe("approvals.err.closed");
    expect(decideFailureKey("run_stopped")).toBe("approvals.err.runStopped");
    expect(decideFailureKey("other")).toBeNull();
  });
});
