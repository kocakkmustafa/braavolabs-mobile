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
    expect(getPalette("light").background).toBe("#ECE9E4");
    expect(getPalette("dark").background).toBe("#121110");
    expect(Object.keys(getPalette("light"))).toEqual(Object.keys(getPalette("dark")));
  });
});

for (const mode of ["light", "dark"] as const) {
  const colors = getPalette(mode);
  describe(`${mode} contrast`, () => {
    for (const text of ["textPrimary", "textSecondary", "textMuted", "textFaint", "success", "warning", "danger", "text1", "text2", "text3", "approval", "working", "statusWaiting"] as const) {
      it(`${text} meets normal-text AA on core surfaces`, () => {
        for (const surface of ["background", "surface", "surfaceContainer", "sidebar", "selected", "surfaceHigh", "surfaceVariant"] as const) {
          expect(contrast(colors[text], colors[surface]), `${text}/${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
    it("keeps text4 and the status dots visible (3:1) on core surfaces", () => {
      for (const token of ["text4", "dotWorking", "dotApproval", "dotError", "dotDone"] as const) {
        for (const surface of ["background", "surface", "sidebar", "selected"] as const) {
          expect(contrast(colors[token], colors[surface]), `${token}/${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
    it("keeps diff text and the focus ring readable on core surfaces", () => {
      for (const token of ["diffAdd", "diffDel"] as const) {
        for (const surface of ["background", "surface", "sidebar", "selected"] as const) {
          expect(contrast(colors[token], colors[surface]), `${token}/${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const surface of ["background", "surface", "sidebar", "selected"] as const) {
        expect(contrast(colors.focus, colors[surface]), `focus/${surface}`).toBeGreaterThanOrEqual(3);
      }
    });
    it("keeps the primary button readable", () => {
      expect(contrast(colors.onPrimary, colors.buttonPrimary)).toBeGreaterThanOrEqual(4.5);
    });
  });
}

describe("Ilık Grafit tokens", () => {
  it("carries the spec state hues and no accent colour", () => {
    expect(getPalette("dark")).toMatchObject({ dotWorking: "#D9B26E", dotApproval: "#C5B6E6", dotError: "#E8958C", queued: "#5E5C59", buttonPrimary: "#EDEAE7", onPrimary: "#1A1918" });
    expect(getPalette("light")).toMatchObject({ dotWorking: "#9A6E22", dotError: "#C0574B", buttonPrimary: "#1F1E1C", onPrimary: "#FAF9F7" });
    expect(getPalette("dark").glassBorder).toBe("transparent");
  });
});

describe("text4 is reserved for non-text use", () => {
  it("is not used for body text in screens or components (below 4.5:1 on light surfaces)", async () => {
    const { execSync } = await import("node:child_process");
    const hits = execSync("grep -rIlw text4 app components || true", { encoding: "utf8" }).trim();
    expect(hits).toBe("");
  });
});
