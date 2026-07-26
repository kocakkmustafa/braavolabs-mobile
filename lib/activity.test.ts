import { describe, it, expect } from "vitest";
import { isNoiseAction, filterActivity } from "./activity";

describe("isNoiseAction", () => {
  it("drops the read that actually flooded the feed", () => {
    // `company.list` fires on every /companies poll; one minute of walking
    // around the app buried the real events under eight of these.
    expect(isNoiseAction("company.list")).toBe(true);
  });

  it("keeps everything that happened TO the business", () => {
    for (const a of [
      "run.completed",
      "run.execute",
      "run.fail",
      "run_step.complete",
      "approval.requested",
      "approval.decide",
      "draft.publish",
      "company.create",
      "governance.cost_anomaly",
    ]) {
      expect(isNoiseAction(a)).toBe(false);
    }
  });

  it("keeps auth.login — a sign-in is a security signal, not page noise", () => {
    expect(isNoiseAction("auth.login")).toBe(false);
    expect(isNoiseAction("auth.logout")).toBe(false);
  });

  it("keeps actions it does not recognise", () => {
    // A feed that silently hides an event it failed to classify is worse
    // than a noisy one — new backend verbs must show up, not vanish.
    expect(isNoiseAction("billing.chargeback_opened")).toBe(false);
    expect(isNoiseAction("weird")).toBe(false);
    expect(isNoiseAction("")).toBe(false);
  });

  it("matches on the verb, not a substring of the resource", () => {
    // "listing" is not "list"; "budget.reset" must not match "get".
    expect(isNoiseAction("catalog.listing_created")).toBe(false);
    expect(isNoiseAction("budget.reset")).toBe(false);
  });
});

describe("filterActivity", () => {
  const feed = [
    { action: "company.list" },
    { action: "company.list" },
    { action: "run.completed" },
    { action: "company.list" },
    { action: "approval.requested" },
  ];

  it("returns only real events, in order", () => {
    expect(filterActivity(feed, 10)).toEqual([{ action: "run.completed" }, { action: "approval.requested" }]);
  });

  it("caps at the limit AFTER filtering, so noise cannot eat the budget", () => {
    expect(filterActivity(feed, 1)).toEqual([{ action: "run.completed" }]);
  });

  it("an all-noise page yields an empty feed rather than fake content", () => {
    expect(filterActivity([{ action: "company.list" }], 10)).toEqual([]);
  });
});
