import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import notices from "./fontNotices.json";

describe("font license notices shipped with the mobile app", () => {
  it("contains full OFL text and the copyright line for each embedded font family", () => {
    expect(Object.keys(notices)).toEqual(["Inter", "Space Grotesk", "Google Sans"]);
    for (const [family, notice] of Object.entries(notices)) {
      expect(notice, `${family} copyright`).toMatch(/Copyright 20\d\d/);
      expect(notice, `${family} complete license`).toContain("SIL OPEN FONT LICENSE Version 1.1");
      expect(notice, `${family} redistribution condition`).toContain("provided that each copy");
      expect(notice, `${family} termination`).toContain("TERMINATION");
      expect(notice, `${family} disclaimer`).toContain("DISCLAIMER");
    }
    expect(notices["Google Sans"]).toContain("Copyright 2025 The Google Sans Project Authors");
  });

  it("exposes the embedded notices through a Settings route in every locale", () => {
    const route = readFileSync(decodeURIComponent(new URL("../app/settings/font-licenses.tsx", import.meta.url).pathname), "utf8");
    const settings = readFileSync(decodeURIComponent(new URL("../app/settings/index.tsx", import.meta.url).pathname), "utf8");
    const localeSource = readFileSync(decodeURIComponent(new URL("./i18n.ts", import.meta.url).pathname), "utf8");
    expect(route).toContain('import fontNotices from "../../lib/fontNotices.json"');
    expect(route).toContain("Object.entries(fontNotices).map");
    expect(settings).toContain('router.push("/settings/font-licenses")');
    expect(localeSource.match(/"settings\.fontLicenses":/g)).toHaveLength(14);
  });
});
