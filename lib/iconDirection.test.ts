import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";
import { iconMirrorStyle } from "./iconDirection";

describe("directional icons in RTL", () => {
  it("mirrors back/forward arrows and chevrons only in RTL", () => {
    for (const name of ["arrow_back", "arrow-back", "arrow_forward", "chevron_right", "chevron-left"]) {
      expect(iconMirrorStyle(name, true)).toEqual({ transform: [{ scaleX: -1 }] });
      expect(iconMirrorStyle(name, false)).toBeUndefined();
    }
  });
  it("never mirrors non-directional glyphs", () => {
    for (const name of ["arrow_upward", "play_arrow", "help", "check", "notifications_none"]) {
      expect(iconMirrorStyle(name, true)).toBeUndefined();
    }
  });
  it("is applied by the shared Icon component from the live RTL flag", () => {
    const source = readFileSync(new URL("../components/Icon.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/style=\{iconMirrorStyle\(name, layoutIsRtl\(useLocale\(\)\)\)\}/);
  });
});
