import { describe, expect, it, vi } from "vitest";
import { getAgentActivity } from "./agentPresentation";

describe("agent activity presentation", () => {
  it.each([
    ["RUNNING", "status.running"], ["IDLE", "companyDetail.agentIdle"],
    ["future", "status.unknown"], ["", "status.unknown"], [null, "status.unknown"],
    [undefined, "status.unknown"], ["__proto__", "status.unknown"], ["constructor", "status.unknown"],
  ])("translates compatible status %j with neutral unknown fallback", (status, key) => {
    const translate = vi.fn((k: string) => `translated:${k}`);
    expect(getAgentActivity(null, status, translate)).toBe(`translated:${key}`);
    expect(translate).toHaveBeenCalledWith(key);
  });

  it.each(["Working on a user brief", "RUNNING", "", "   ", "  Türkçe / العربية  "])(
    "preserves freeform activity %j byte-for-byte without translating it", activity => {
      const translate = vi.fn(() => "unused");
      expect(getAgentActivity(activity, "RUNNING", translate)).toBe(activity);
      expect(translate).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, 3, {}, false])("non-text activity %j uses status safely", activity => {
    expect(getAgentActivity(activity, "RUNNING", key => key)).toBe("status.running");
  });
});
