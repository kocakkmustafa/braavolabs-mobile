import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const settings = readFileSync(resolve(ROOT, "app/settings/index.tsx"), "utf8");

// BRA-283: the bare app origin 308-redirects to the marketing home page, which
// shows pricing and an App Store link. Settings "Open web" must open the signed-in
// panel itself, like the empty-state web action (BRA-263).
describe("BRA-283 · Settings 'Open web dashboard' target", () => {
  it("opens the authenticated panel, not the bare origin or a marketing/pricing page", () => {
    const start = settings.indexOf('title={t("settings.openWeb")}');
    expect(start).toBeGreaterThan(-1);
    const row = settings.slice(start, settings.indexOf("/>", start));
    const target = row.match(/openExternalUrl\("([^"]+)"\)/)?.[1] ?? "";
    expect(target).toBe("https://app.braavolabs.com/dashboard");
    const url = new URL(target);
    expect(url.hostname).toBe("app.braavolabs.com");
    expect(url.pathname).not.toBe("/");
    expect(target).not.toMatch(/pricing|billing|plans?|subscribe|www\./i);
    // The visible subtitle stays the plain host name.
    expect(row).toContain('subtitle="app.braavolabs.com"');
  });
});
