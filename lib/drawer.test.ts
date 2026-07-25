import { describe, it, expect } from "vitest";
import { DRAWER_ITEMS, isItemActive, activeLabelKey } from "./drawer";

const byKey = (k: string) => {
  const item = DRAWER_ITEMS.find((i) => i.key === k);
  if (!item) throw new Error(`missing drawer item ${k}`);
  return item;
};

describe("drawer IA", () => {
  it("no match is a prefix of another (keeps isItemActive unambiguous)", () => {
    const matches = DRAWER_ITEMS.map((i) => i.match).filter((m) => m !== "/");
    for (const a of matches) {
      for (const b of matches) {
        if (a === b) continue;
        expect(b.startsWith(`${a}/`)).toBe(false);
      }
    }
  });

  it("dashboard is active only on the root path", () => {
    expect(isItemActive("/", byKey("dashboard"))).toBe(true);
    expect(isItemActive("/companies", byKey("dashboard"))).toBe(false);
  });

  it("detail routes keep their parent item active", () => {
    expect(isItemActive("/companion", byKey("code"))).toBe(true);
    expect(isItemActive("/companion/sess-123", byKey("code"))).toBe(true);
    expect(isItemActive("/companies", byKey("code"))).toBe(false);
    expect(isItemActive("/settings/language", byKey("settings"))).toBe(true);
  });

  it("prefix matching never crosses sibling routes", () => {
    // "/companies" must NOT light up "/companion" (shared "compan" prefix
    // but not a path-segment prefix).
    expect(isItemActive("/companies", byKey("code"))).toBe(false);
    expect(isItemActive("/companion", byKey("company"))).toBe(false);
  });

  it("activeLabelKey resolves the current surface, null when unknown", () => {
    expect(activeLabelKey("/companies")).toBe("drawer.company");
    expect(activeLabelKey("/companion/x")).toBe("drawer.code");
    expect(activeLabelKey("/")).toBe("tab.dashboard");
    expect(activeLabelKey("/definitely-not-a-route")).toBeNull();
  });
});
