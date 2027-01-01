import { describe, it, expect } from "vitest";
import { classifyPath, routeGeneration, type GenClass, type Route } from "./offlineRouting";

describe("classifyPath", () => {
  it("mobile Ask (/research/cascade) is a single-shot helper, not a server run", () => {
    // One prompt in, one answer out — no agent loop, no tools. So offline
    // mode treats it as an AI request to block, and it
    // must never be misread as "unknown-write" (which would dev-warn as a leak).
    expect(classifyPath("/research/cascade", "POST", true)).toBe("single-shot");
  });

  it("classifies server-orchestrated run endpoints (with :id params)", () => {
    expect(classifyPath("/pipelines/abc123/run", "POST", true)).toBe("server-run");
    expect(classifyPath("/runs/xyz-9/steer", "POST", true)).toBe("server-run");
    expect(classifyPath("/approvals/a1/decide", "POST", true)).toBe("server-run");
    expect(classifyPath("/drafts/d7/approve", "POST", true)).toBe("server-run");
  });

  it("classifies the single-shot explain helper", () => {
    expect(classifyPath("/runs/xyz-9/explain", "POST", false)).toBe("single-shot");
  });

  it("classifies the relay companion commands endpoint (Slice 3) as server-run — blockable offline", () => {
    expect(classifyPath("/relay/sessions/s1/commands", "POST", true)).toBe("server-run");
    // reads (list + poll) are GET, so they fall through to infra like every
    // other dashboard read — always cloud even when offline mode is on.
    expect(classifyPath("/relay/sessions", "GET", false)).toBe("infra");
    expect(classifyPath("/relay/sessions/s1/events/poll?after=5", "GET", false)).toBe("infra");
  });

  it("classifies infra: auth/push writes, reads, and the cost-estimate GET", () => {
    expect(classifyPath("/auth/refresh", "POST", true)).toBe("infra"); // known infra write — must silent-cloud even offline
    expect(classifyPath("/auth/apple/mobile", "POST", true)).toBe("infra");
    expect(classifyPath("/devices/push-token", "POST", true)).toBe("infra");
    expect(classifyPath("/users/me", "GET", false)).toBe("infra");
    expect(classifyPath("/pipelines/abc/cost-estimate", "GET", false)).toBe("infra");
    expect(classifyPath("/approvals?status=PENDING", "GET", false)).toBe("infra");
    expect(classifyPath("/pipelines/abc/run", "GET", false)).toBe("server-run"); // pattern wins regardless of method
  });

  it("allows only the exact personal export continuation POST", () => {
    expect(classifyPath("/users/me/export/page", "POST", true)).toBe("infra");
    expect(classifyPath("/paired-stops/v1/review", "POST", true)).toBe("infra");
    expect(classifyPath("/paired-stops/v1/record", "POST", true)).toBe("infra");
    expect(classifyPath("/paired-stops/v1/receipt", "POST", true)).toBe("infra");
    expect(classifyPath("/paired-stops/v1/other", "POST", true)).toBe("unknown-write");
    expect(classifyPath("/users/me/export/page", "PATCH", true)).toBe("unknown-write");
    expect(classifyPath("/users/me/export/page/other", "POST", true)).toBe("unknown-write");
  });

  it("treats allowlist-unknown writes as unknown-write (fail-safe against a future generative endpoint)", () => {
    expect(classifyPath("/runs/r1/rewrite", "POST", true)).toBe("unknown-write");
    expect(classifyPath("/companies", "POST", true)).toBe("unknown-write");
    expect(classifyPath("/pipelines/p1", "PATCH", true)).toBe("unknown-write");
  });

  it("preserves reads and the known bodyless company archive", () => {
    expect(classifyPath("/companies", "GET", false)).toBe("infra");
    expect(classifyPath("/companies/c1", "DELETE", false)).toBe("infra");
    expect(classifyPath("/some/new/read", "GET", false)).toBe("infra");
  });

  it("ignores query strings and is case-insensitive on method", () => {
    expect(classifyPath("/runs/r1/explain?foo=bar", "post", false)).toBe("single-shot");
    expect(classifyPath("/pipelines/p1/run?x=1", "post", true)).toBe("server-run");
  });
});

describe("routeGeneration — AI request blocking", () => {
  const CLASSES: GenClass[] = ["server-run", "single-shot", "infra", "unknown-write"];

  it("offline OFF: everything goes to the cloud (unchanged behavior)", () => {
    for (const cls of CLASSES) {
      expect(routeGeneration({ offlineMode: false, cls })).toBe<Route>("cloud");
    }
  });

  it("offline ON + infra: ALWAYS cloud — login/refresh/reads must keep working offline", () => {
    expect(routeGeneration({ offlineMode: true, cls: "infra" })).toBe("cloud");
  });

  it("offline ON + server-run: BLOCKED ", () => {
    expect(routeGeneration({ offlineMode: true, cls: "server-run" })).toBe("blocked");
  });

  it("offline ON + single-shot blocks the request", () => {
    const r = routeGeneration({ offlineMode: true, cls: "single-shot" });
    expect(r).toBe("blocked");
    expect(r).not.toBe("cloud");
  });

  it("offline ON + unknown-write blocks", () => {
    expect(routeGeneration({ offlineMode: true, cls: "unknown-write" })).toBe("blocked");
  });

  it("INVARIANT: while offline ON, no class silently reaches the cloud", () => {
    // Reads and specifically inventoried non-generative writes retain network
    // access. AI and unrecognized mutations require a separate explicit action.
    for (const cls of CLASSES) {
      const r = routeGeneration({ offlineMode: true, cls });
      if (cls === "infra") {
        expect(r).toBe("cloud");
      } else {
        expect(r).not.toBe("cloud"); // AI/unknown-write must never silent-cloud
      }
    }
  });
});

describe("SOH-09 d digest setter", () => {
  it("PATCH /pipelines/:id/digest generates nothing, so it is sent with AI requests blocked", () => {
    expect(classifyPath("/pipelines/p1/digest", "PATCH", true)).toBe("infra");
    expect(routeGeneration({ offlineMode: true, cls: classifyPath("/pipelines/p1/digest", "PATCH", true) })).toBe("cloud");
  });
  it("ignores a query string like every other path", () => {
    expect(classifyPath("/pipelines/p1/digest?x=1", "PATCH", true)).toBe("infra");
  });
  it("matches only this route and method", () => {
    for (const m of ["POST", "PUT", "DELETE"]) expect(classifyPath("/pipelines/p1/digest", m, true)).toBe("unknown-write");
    for (const p of ["/pipelines/p1/digest/x", "/pipelines/digest", "/pipelines//digest", "/pipelines/p1/x/digest", "/pipelines/../digest"])
      expect(classifyPath(p, "PATCH", true)).toBe("unknown-write");
  });
});

describe("KOD-02 a run for a chosen computer", () => {
  const id = "11111111-2222-4333-8444-aaaaaaaaaaaa";
  it("starts on the server like every run; a computer's name generates nothing", () => {
    expect(classifyPath("/pipelines/p1/run-on-computer", "POST", true)).toBe("server-run");
    expect(classifyPath(`/executor/v1/computers/${id}`, "PATCH", true)).toBe("infra");
  });
  it("matches only these routes and methods", () => {
    for (const m of ["POST", "PUT"]) expect(classifyPath(`/executor/v1/computers/${id}`, m, true)).toBe("unknown-write");
    for (const p of ["/executor/v1/computers", `/executor/v1/computers/${id}/x`, "/executor/v1/computers/.."]) expect(classifyPath(p, "PATCH", true)).toBe("unknown-write");
  });
});

describe("MAL-08 limit and agent settings of a company", () => {
  it("generate nothing, so they are sent with AI requests blocked", () => {
    expect(classifyPath("/companies/c1/budget", "PATCH", true)).toBe("infra");
    expect(classifyPath("/companies/c1/agents/a1", "PATCH", true)).toBe("infra");
  });
  it("match only these routes and methods", () => {
    for (const [m, p] of [
      ["POST", "/companies/c1/budget"], ["PATCH", "/companies/c1/budget/x"], ["PATCH", "/companies/budget/x/y"], ["POST", "/companies/c1/agents"],
      ["POST", "/companies/c1/agents/compose"], ["PATCH", "/companies/c1/agents/a1/x"], ["PATCH", "/companies/c1/agents/.."],
      ["PATCH", "/companies/c1/agents"], ["POST", "/companies/c1/resume"], ["POST", "/companies/c1/pause"], ["PATCH", "/companies/c1/model-mode"],
    ] as const) expect(classifyPath(p, m, true), `${m} ${p}`).toBe("unknown-write");
  });
});

describe("SOH-08 which agent roles may use a memory entry", () => {
  it("generates nothing, so it is sent with AI requests blocked", () => {
    expect(classifyPath("/memory/m_1/roles", "POST", true)).toBe("infra");
  });
  it("matches only this route and method", () => {
    for (const [m, p] of [["PUT", "/memory/m_1/roles"], ["POST", "/memory/m_1/roles/x"], ["POST", "/memory/../roles"], ["POST", "/memory/roles"],
      ["POST", "/memory/m_1/consent"], ["POST", "/memory/m_1/edit"], ["POST", "/x/memory/m_1/roles"]] as const) {
      expect(classifyPath(p, m, true), `${m} ${p}`).toBe("unknown-write");
    }
  });
});
