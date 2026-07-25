import { describe, it, expect } from "vitest";
import { classifyPath, routeGeneration, type GenClass, type Route } from "./offlineRouting";

describe("classifyPath", () => {
  it("mobile Ask (/research/cascade) is a single-shot helper, not a server run", () => {
    // One prompt in, one answer out — no agent loop, no tools. So offline
    // mode may route it on-device instead of blocking the Chat screen, and it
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
    expect(classifyPath("/auth/apple", "POST", true)).toBe("infra");
    expect(classifyPath("/devices", "POST", true)).toBe("infra"); // registerPushToken
    expect(classifyPath("/users/me", "GET", false)).toBe("infra");
    expect(classifyPath("/pipelines/abc/cost-estimate", "GET", false)).toBe("infra");
    expect(classifyPath("/approvals?status=PENDING", "GET", false)).toBe("infra");
    expect(classifyPath("/pipelines/abc/run", "GET", false)).toBe("server-run"); // pattern wins regardless of method
  });

  it("treats allowlist-unknown writes as unknown-write (fail-safe against a future generative endpoint)", () => {
    expect(classifyPath("/runs/r1/rewrite", "POST", true)).toBe("unknown-write");
    expect(classifyPath("/companies", "POST", true)).toBe("unknown-write");
    expect(classifyPath("/pipelines/p1", "PATCH", true)).toBe("unknown-write");
  });

  it("treats unknown reads / bodyless requests as infra (login/reads never get blocked or warned)", () => {
    expect(classifyPath("/companies", "GET", false)).toBe("infra");
    expect(classifyPath("/companies/c1", "DELETE", false)).toBe("infra");
    expect(classifyPath("/some/new/read", "GET", false)).toBe("infra");
  });

  it("ignores query strings and is case-insensitive on method", () => {
    expect(classifyPath("/runs/r1/explain?foo=bar", "post", false)).toBe("single-shot");
    expect(classifyPath("/pipelines/p1/run?x=1", "post", true)).toBe("server-run");
  });
});

describe("routeGeneration — HYBRID offline policy", () => {
  const CLASSES: GenClass[] = ["server-run", "single-shot", "infra", "unknown-write"];

  it("offline OFF: everything goes to the cloud (unchanged behavior)", () => {
    for (const cls of CLASSES) {
      for (const onDeviceAvailable of [true, false]) {
        expect(routeGeneration({ offlineMode: false, onDeviceAvailable, cls })).toBe<Route>("cloud");
      }
    }
  });

  it("offline ON + infra: ALWAYS cloud — login/refresh/reads must keep working offline", () => {
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: false, cls: "infra" })).toBe("cloud");
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: true, cls: "infra" })).toBe("cloud");
  });

  it("offline ON + server-run: BLOCKED (server-orchestrated runs cannot go on-device)", () => {
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: false, cls: "server-run" })).toBe("blocked");
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: true, cls: "server-run" })).toBe("blocked");
  });

  it("offline ON + single-shot + backend available: routes on-device", () => {
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: true, cls: "single-shot" })).toBe("on-device");
  });

  it("offline ON + single-shot + NO backend (today's reality): cloud-with-warning, NEVER silent-cloud or blocked", () => {
    const r = routeGeneration({ offlineMode: true, onDeviceAvailable: false, cls: "single-shot" });
    expect(r).toBe("cloud-with-warning");
    expect(r).not.toBe("cloud");
    expect(r).not.toBe("blocked");
  });

  it("offline ON + unknown-write: cloud-with-warning — egress is never SILENT while offline", () => {
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: false, cls: "unknown-write" })).toBe("cloud-with-warning");
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: true, cls: "unknown-write" })).toBe("cloud-with-warning");
  });

  it("INVARIANT: while offline ON, no class silently reaches the cloud", () => {
    // Every route while offline must be either blocked, on-device, or an
    // EXPLICIT cloud-with-warning — never a bare 'cloud' except for infra
    // (auth/reads), which is intentional and safe (no user AI content).
    for (const cls of CLASSES) {
      for (const onDeviceAvailable of [true, false]) {
        const r = routeGeneration({ offlineMode: true, onDeviceAvailable, cls });
        if (cls === "infra") {
          expect(r).toBe("cloud");
        } else {
          expect(r).not.toBe("cloud"); // AI/unknown-write must never silent-cloud
        }
      }
    }
  });
});
