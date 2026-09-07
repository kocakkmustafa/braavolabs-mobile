import { describe, expect, it } from "vitest";
import { getPalette, resolveAppearance } from "./palette";

function luminance(hex: string) {
  const rgb = hex.slice(1).match(/.{2}/g)!.map((part) => {
    const c = parseInt(part, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

describe("appearance resolution", () => {
  it("follows system and safely defaults when the OS is unavailable", () => {
    expect(resolveAppearance("system", "light")).toBe("light");
    expect(resolveAppearance("system", "dark")).toBe("dark");
    expect(resolveAppearance("system", null)).toBe("dark");
  });
  it("respects an explicit preference", () => {
    expect(resolveAppearance("light", "dark")).toBe("light");
    expect(resolveAppearance("dark", "light")).toBe("dark");
  });
  it("matches the approved workbench and keeps alias parity", () => {
    expect(getPalette("light").background).toBe("#faf9f6");
    expect(getPalette("dark").background).toBe("#232420");
    expect(Object.keys(getPalette("light"))).toEqual(Object.keys(getPalette("dark")));
  });
});

for (const mode of ["light", "dark"] as const) {
  const colors = getPalette(mode);
  describe(`${mode} contrast`, () => {
    for (const text of ["textPrimary", "textSecondary", "textMuted", "textFaint", "success", "warning", "danger"] as const) {
      it(`${text} meets normal-text AA on core surfaces`, () => {
        for (const surface of ["background", "surface", "surfaceContainer", "sidebar", "selected", "surfaceHigh", "surfaceVariant"] as const) {
          expect(contrast(colors[text], colors[surface]), `${text}/${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
    it("keeps the primary button readable", () => {
      expect(contrast(colors.onPrimary, colors.buttonPrimary)).toBeGreaterThanOrEqual(4.5);
    });
  });
}
