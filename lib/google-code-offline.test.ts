import { describe, it, expect } from "vitest";
import { classifyPath, routeGeneration } from "./offlineRouting";
describe("Google native code exchange with AI blocking preference", () => {
  it("allows only the exact non-generative POST inventory entry", () => {
    expect(classifyPath("/auth/google/mobile/code", "POST", true)).toBe("infra");
    expect(routeGeneration({ offlineMode: true, onDeviceAvailable: false,
      cls: classifyPath("/auth/google/mobile/code", "POST", true) })).toBe("cloud");
  });
  it("keeps sibling and unknown POSTs and generative requests blocked", () => {
    for (const path of ["/auth/google/mobile/code/extra", "/auth/google/mobile/unknown", "/unknown", "/research/cascade", "/pipelines/p1/run"]) {
      expect(routeGeneration({ offlineMode: true, onDeviceAvailable: false,
        cls: classifyPath(path, "POST", true) })).toBe("blocked");
    }
    expect(classifyPath("/auth/google/mobile/code", "PUT", true)).toBe("unknown-write");
  });
});
