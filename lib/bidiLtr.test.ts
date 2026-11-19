import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LTR_TEXT } from "./bidi";

const read = (p: string) => readFileSync(decodeURIComponent(new URL(p, import.meta.url).pathname), "utf8");

describe("RTL lock: path/URL/identifier text stays left-to-right (BRA-ADAY-8)", () => {
  it("LTR_TEXT is writingDirection ltr", () => {
    expect(LTR_TEXT).toEqual({ writingDirection: "ltr" });
  });
  it("tool-call chip carries LTR_TEXT", () => {
    const src = read("../app/runs/[id].tsx");
    const chip = src.slice(src.indexOf("function ToolChip"), src.indexOf("{toolName}"));
    expect(chip).toContain("...LTR_TEXT");
  });
  it("MoreRow applies LTR_TEXT only when subtitleLtr is set, and the support address opts in", () => {
    const row = read("../components/MoreRow.tsx");
    expect(row).toContain("...(subtitleLtr ? LTR_TEXT : null)");
    const settings = read("../app/settings/index.tsx");
    const at = settings.indexOf('subtitle="support@yulalab.com"');
    expect(settings.slice(at, at + 80)).toContain("subtitleLtr");
    const web = settings.indexOf('subtitle="app.braavolabs.com"');
    expect(settings.slice(web, web + 80)).toContain("subtitleLtr");
  });
});
