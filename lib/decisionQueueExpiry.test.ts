import { describe, expect, it } from "vitest";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { approvalExpiry, decideFailureKey, decideFailureKind, expiryAnnouncement, expiryLabel, expiryStage, homeExpiryKey, refreshExpiry, remainingTime } from "./decisionQueue";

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

  it("a past or exactly-now expiresAt is only clock-expired: the phone clock never closes a decision", () => {
    expect(approvalExpiry({ expiresAt: "2026-12-05T11:59:59Z" }, NOW)).toEqual({ kind: "clock-expired" });
    expect(approvalExpiry({ expiresAt: "2026-12-05T12:00:00Z" }, NOW)).toEqual({ kind: "clock-expired" });
  });

  it("status EXPIRED is server-expired whatever the clock says", () => {
    expect(approvalExpiry({ status: "EXPIRED", expiresAt: "2099-01-01T00:00:00Z" }, NOW)).toEqual({ kind: "server-expired" });
    expect(approvalExpiry({ status: "EXPIRED" }, NOW)).toEqual({ kind: "server-expired" });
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

  it("server-expired says so; clock-expired only says 'probably' (the server decides)", () => {
    expect(expiryLabel({ kind: "server-expired" }, NOW)).toEqual({ key: "approvals.expired" });
    expect(expiryLabel({ kind: "clock-expired" }, NOW)).toEqual({ key: "approvals.expiredProbably" });
  });

  it("active names the remaining time with the shared time.in* key", () => {
    expect(expiryLabel(active(5 * 60_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inMinutes", n: 5 });
    expect(expiryLabel(active(4 * 3_600_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inHours", n: 4 });
    expect(expiryLabel(active(72 * 3_600_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inDays", n: 3 });
  });

  it("none says nothing; an active row whose time just ran out says 'probably expired'", () => {
    expect(expiryLabel({ kind: "none" }, NOW)).toBeNull();
    expect(expiryLabel({ kind: "active", expiresAt: new Date(NOW - 1000).toISOString() }, NOW)).toEqual({ key: "approvals.expiredProbably" });
  });
});

describe("refreshExpiry (the card's own ticking clock)", () => {
  it("an active expiry that passed becomes clock-expired, never server-expired", () => {
    expect(refreshExpiry({ kind: "active", expiresAt: new Date(NOW - 1000).toISOString() }, NOW)).toEqual({ kind: "clock-expired" });
    const future = { kind: "active", expiresAt: new Date(NOW + 1000).toISOString() } as const;
    expect(refreshExpiry(future, NOW)).toEqual(future);
    expect(refreshExpiry({ kind: "server-expired" }, NOW)).toEqual({ kind: "server-expired" });
    expect(refreshExpiry({ kind: "none" }, NOW)).toEqual({ kind: "none" });
  });
});

describe("expiryStage and expiryAnnouncement (iOS VoiceOver: announce once per boundary, never every second)", () => {
  const at = (ms: number) => ({ kind: "active", expiresAt: new Date(NOW + ms).toISOString() }) as const;
  const HOUR = 3_600_000;

  it("stage follows the unit shown, then 'probably-expired', then 'expired'", () => {
    expect(expiryStage({ kind: "none" }, NOW)).toBe("none");
    expect(expiryStage(at(72 * HOUR), NOW)).toBe("days");
    expect(expiryStage(at(5 * HOUR), NOW)).toBe("hours");
    expect(expiryStage(at(5 * 60_000), NOW)).toBe("minutes");
    expect(expiryStage(at(-1000), NOW)).toBe("probably-expired");
    expect(expiryStage({ kind: "clock-expired" }, NOW)).toBe("probably-expired");
    expect(expiryStage({ kind: "server-expired" }, NOW)).toBe("expired");
  });

  it("the first render never announces", () => {
    expect(expiryAnnouncement(null, "hours", at(5 * HOUR), NOW)).toBeNull();
  });

  it("the same stage never announces again (a ticking second changes nothing)", () => {
    expect(expiryAnnouncement("minutes", "minutes", at(4 * 60_000), NOW)).toBeNull();
  });

  it("crossing a boundary announces the new label once", () => {
    expect(expiryAnnouncement("hours", "minutes", at(50 * 60_000), NOW)).toEqual({ key: "approvals.expiresIn", unitKey: "time.inMinutes", n: 50 });
    expect(expiryAnnouncement("minutes", "probably-expired", { kind: "clock-expired" }, NOW)).toEqual({ key: "approvals.expiredProbably" });
    expect(expiryAnnouncement("probably-expired", "expired", { kind: "server-expired" }, NOW)).toEqual({ key: "approvals.expired" });
  });

  it("no announcement when the stage becomes none", () => {
    expect(expiryAnnouncement("hours", "none", { kind: "none" }, NOW)).toBeNull();
  });
});

describe("homeExpiryKey (home card note: the clock only warns, flag on only)", () => {
  const f = (v2: boolean, serverExpired: boolean, clockExpired: boolean) => ({ v2, serverExpired, clockExpired });
  it("server-expired shows 'expired' with the flag on or off (today's behaviour)", () => {
    expect(homeExpiryKey(f(true, true, false))).toBe("approvals.expired");
    expect(homeExpiryKey(f(false, true, false))).toBe("approvals.expired");
  });
  it("clock-expired shows 'probably expired' only with the flag on", () => {
    expect(homeExpiryKey(f(true, false, true))).toBe("approvals.expiredProbably");
    expect(homeExpiryKey(f(false, false, true))).toBeNull();
  });
  it("live shows nothing", () => {
    expect(homeExpiryKey(f(true, false, false))).toBeNull();
    expect(homeExpiryKey(f(false, false, false))).toBeNull();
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
