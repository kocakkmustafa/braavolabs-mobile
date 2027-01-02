import { describe, expect, it } from "vitest";
import { classifyPath, refusesApproval } from "./offlineRouting";

// Product API inventory, deliberately independent from the implementation list.
const allowed: [string, string][] = [
  ["POST", "/auth/login"], ["POST", "/auth/register"],
  ["POST", "/auth/forgot-password"], ["POST", "/auth/verify-email/resend"],
  ["POST", "/auth/apple/mobile"], ["POST", "/auth/google/mobile"],
  ["POST", "/auth/github/mobile"], ["POST", "/auth/refresh"],
  ["POST", "/auth/logout"], ["POST", "/devices/push-token"],
  ["DELETE", "/devices/push-token"], ["DELETE", "/devices/push-session"], ["PATCH", "/devices/push-token/locale"], ["PATCH", "/devices/notification-prefs"], ["POST", "/devices/notification-test"],
  ["POST", "/users/me/ai-consent"], ["POST", "/users/me/report-content"],
  ["DELETE", "/users/me"], ["PATCH", "/companies/c1"],
  ["DELETE", "/companies/c1"], ["POST", "/billing/iap/verify"],
  ["POST", "/auth/second-step"], ["POST", "/auth/pairing-session"], ["POST", "/telegram/v1/link"], ["DELETE", "/telegram/v1/link"], ["POST", "/telegram/v1/pending"], ["POST", "/telegram/v1/open"], ["POST", "/telegram/v1/decline"],
  ["POST", "/approvals/a1/paired/review"], ["POST", "/approval-frames/v1/p1/frame"], ["POST", "/approvals/paired/receipt"],
  ["POST", "/artifact-review/v1/pending"], ["POST", "/artifact-review/v1/preview"],
  ["POST", "/watch-decisions/v1/grants"], ["POST", "/watch-decisions/v1/receipt"],
  ["POST", "/media/phone-installations"], ["DELETE", "/media/phone-installations/i1"],
  ["POST", "/media/caller-grants"], ["DELETE", "/media/caller-grants/g1"],
];
const reads = [
  "/users/me", "/dashboard/health", "/dashboard/usage", "/dashboard/finance",
  "/dashboard/runs?limit=2&offset=0", "/dashboard/activity?limit=2&offset=0",
  "/dashboard/risk-events?limit=2", "/dashboard/agent-performance",
  "/companies", "/companies/c1", "/companies/c1/activity-feed?limit=2",
  "/pipelines?companyId=c1", "/pipelines/p1", "/pipelines/scheduled",
  "/pipelines/p1/cost-estimate", "/runs/r1", "/approvals?status=PENDING",
  "/drafts?companyId=c1", "/onboarding/status", "/devices/notification-prefs",
  "/relay/sessions", "/relay/sessions/s1/events/poll?after=2",
  "/billing/usage", "/billing/subscription", "/billing/iap/entitlement",
];

describe("mobile method/path inventory", () => {
  it.each(allowed)("preserves %s %s with or without a body", (method, path) => {
    for (const body of [true, false]) {
      expect(classifyPath(path, method, body)).toBe("infra");
      expect(classifyPath(`${path}?trace=1`, method.toLowerCase(), body)).toBe("infra");
    }
  });

  it.each(allowed)("does not widen the mutation permission for %s %s", (method, path) => {
    for (const extra of [`${path}/future`, `/future${path}`]) {
      expect(classifyPath(extra, method, true)).toBe("unknown-write");
    }
    for (const wrongMethod of ["POST", "PUT", "PATCH", "DELETE"]) {
      if (!allowed.some(([m, p]) => m === wrongMethod && p === path)) {
        expect(classifyPath(path, wrongMethod, true)).toBe("unknown-write");
      }
    }
  });

  it.each(["/approval-frames/v1/deposit", "/approval-frames/v1/revoke", "/approval-frames/v1/p1/x/frame"])(
    "lets only the picture of one approval through, not %s", (path) => {
      expect(classifyPath(path, "POST", true)).toBe("unknown-write");
    });

  it.each(reads)("preserves read access to %s", (path) => {
    expect(classifyPath(path, "GET", false)).toBe("infra");
    expect(classifyPath(path, "HEAD", false)).toBe("infra");
  });

  it.each([
    ["/pipelines/p1/run", "server-run"], ["/runs/r1/steer", "server-run"],
    ["/approvals/a1/decide", "server-run"], ["/drafts/d1/approve", "server-run"],
    ["/relay/sessions/s1/commands", "server-run"],
    ["/runs/r1/explain", "single-shot"], ["/research/cascade", "single-shot"],
  ])("keeps AI priority for %s regardless of method/body", (path, expected) => {
    for (const method of ["POST", "GET", "HEAD", "DELETE"]) {
      for (const body of [true, false]) expect(classifyPath(path!, method, body)).toBe(expected);
    }
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT"])(
    "fails closed for unknown %s independent of body", (method) => {
      for (const path of ["/future", "/auth/future-ai", "/devices/future-ai"]) {
        for (const body of [true, false]) expect(classifyPath(path, method, body)).toBe("unknown-write");
      }
    },
  );

  it.each(["/companies/.", "/companies/..", "/companies/%2e%2e", "/companies/a\\b", "/companies/.\t."])(
    "does not authorize a company segment that URL handling can reinterpret: %s", (path) => {
      expect(classifyPath(path, "PATCH", true)).toBe("unknown-write");
    },
  );

  it.each([
    "/companies/..\u0000", "/companies/..\u001f", "/companies/..\u007f",
    "/research/cascade#fragment", "/research/ca\tscade", "/research/dummy/../cascade",
    "/research/./cascade", "/research/%63ascade", "/research/ca%09scade",
    "/research/dummy/%2e%2e/cascade", "/research\\cascade",
  ])("fails closed before read classification for ambiguous raw URL %s", (path) => {
    for (const method of ["GET", "HEAD", "PATCH", "DELETE"]) {
      expect(classifyPath(path, method, false)).toBe("unknown-write");
    }
  });
});

describe("a no to an approval", () => {
  const no = { decision: "REJECTED" }, yes = { decision: "APPROVED" };
  const signed = (payload: object) => ({ envelope: { payload } });
  const routes: [string, (said: object) => object][] = [
    ["/approvals/a1/decide", said => said],
    ["/approvals/p16_1/paired/decide", said => ({ ...said, ...signed(said) })],
    ["/telegram/v1/decide", said => ({ updateId: "7", ...said, ...signed(said) })],
    ["/pipelines/ordered-reviews/r1/decide", said => ({ ...said, ...signed(said) })],
    ["/artifact-review/v1/decide", said => ({ approvalId: "a1", confirmation: { ...said, ...signed(said) } })],
    ["/artifact-review/v1/decide", said => ({ approvalId: "a1", confirmation: { ...said, words: '{"decision":"APPROVED"}', ...signed(said) } })],
    ["/watch-decisions/v1/decisions", said => ({ approvalId: "a1", ...signed(said) })],
  ];
  it.each(routes)("is told from a yes on %s", (path, body) => {
    expect(refusesApproval(path, "POST", JSON.stringify(body(no)))).toBe(true);
    expect(refusesApproval(path, "post", JSON.stringify(body(no)))).toBe(true);
    expect(refusesApproval(path, "POST", JSON.stringify(body(yes)))).toBe(false);
    // The route itself stays one of those that are blocked.
    expect(classifyPath(path, "POST", true)).not.toBe("infra");
  });

  it.each([
    ["nothing", undefined], ["no text", {}], ["no JSON", "REJECTED"], ["a list", '[{"decision":"REJECTED"}]'], ["null", "null"],
    ["no decision", "{}"], ["another word", '{"decision":"rejected"}'], ["a list of words", '{"decision":["REJECTED"]}'],
    ["a no around a signed yes", JSON.stringify({ ...no, ...signed(yes) })], ["a yes around a signed no", JSON.stringify({ ...yes, ...signed(no) })],
    ["a no beside a confirmed yes", JSON.stringify({ ...no, confirmation: yes })],
  ])("is not read into %s", (_name, body) => {
    expect(refusesApproval("/approvals/a1/decide", "POST", body)).toBe(false);
  });

  it("counts only on the routes that answer approvals", () => {
    const body = JSON.stringify(no);
    for (const path of ["/approvals/a1/open", "/approvals/a1/decide/x", "/approvals/a1/decide?x=1", "/approvals/../decide", "/approvals//decide",
      "/approvals/%2e%2e/decide", "/runs/r1/steer", "/pipelines/p1/run", "/drafts/d1/approve", "/telegram/v1/confirm", "/future"]) {
      expect(refusesApproval(path, "POST", body), path).toBe(false);
    }
    for (const method of ["GET", "PUT", "PATCH", "DELETE"]) expect(refusesApproval("/approvals/a1/decide", method, body)).toBe(false);
  });
});
