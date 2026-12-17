import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { workspaceEmptyState } from "./workspaceEmptyState";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dashboard = readFileSync(resolve(ROOT, "app/(tabs)/index.tsx"), "utf8");
const companies = readFileSync(resolve(ROOT, "app/(tabs)/companies.tsx"), "utf8");

// BRA-263: the empty-workspace "Choose a plan" button led Android users to a
// notice that says subscriptions start on iOS: a dead end. Only iOS sells plans.
describe("BRA-263 · empty workspace call to action", () => {
  it("keeps the subscribed flow unchanged on every platform", () => {
    for (const platform of ["ios", "android", "web"] as const) {
      expect(workspaceEmptyState({ platform, planActive: true })).toEqual({
        descriptionKey: "empty.workspaceDesc",
        primary: { labelKey: "empty.openWeb", target: "web" },
        secondary: null,
      });
    }
  });

  it("keeps the iOS not-subscribed flow unchanged: choose a plan, then already-subscribed web link", () => {
    expect(workspaceEmptyState({ platform: "ios", planActive: false })).toEqual({
      descriptionKey: "empty.workspaceDesc",
      primary: { labelKey: "empty.subscribe", target: "plans" },
      secondary: { labelKey: "empty.alreadySubscribed", target: "web" },
    });
  });

  it("Android / other platforms, not subscribed: no plan button, an honest note, one web action for subscribers", () => {
    for (const platform of ["android", "web"] as const) {
      expect(workspaceEmptyState({ platform, planActive: false })).toEqual({
        descriptionKey: "empty.workspaceDescNoPlan",
        primary: { labelKey: "empty.alreadySubscribed", target: "web" },
        secondary: null,
      });
    }
  });

  it.each([["Dashboard", dashboard], ["Companies", companies]])(
    "%s routes only web actions through recoverable dashboard opening", (_, source) => {
      const start = source.indexOf("const runEmptyAction =");
      const action = source.slice(start, source.indexOf("return (", start));
      const code = ts.transpileModule(action, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
      const push = vi.fn();
      const openExternalUrl = vi.fn();
      const openWithRetry = vi.fn((_label, open) => open());
      const run = runInNewContext(code + "\nrunEmptyAction;", {
        isCurrentVisit: () => true, openExternalUrl, openWithRetry, router: { push }, WEB_DASHBOARD_URL: "https://app.braavolabs.com/dashboard",
      });
      run("plans");
      expect(push).toHaveBeenCalledExactlyOnceWith("/settings/plans");
      expect(openWithRetry).not.toHaveBeenCalled();
      run("web");
      expect(openWithRetry).toHaveBeenCalledExactlyOnceWith("empty.openWeb", expect.any(Function));
      expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://app.braavolabs.com/dashboard");
      expect(push).toHaveBeenCalledOnce();
    },
  );

  it("both tab screens render from the helper and never hard-wire the plans button", () => {
    for (const source of [dashboard, companies]) {
      expect(source).toContain("workspaceEmptyState(");
      expect(source).not.toContain('t("empty.subscribe")');
      expect(source).not.toContain('t("empty.alreadySubscribed")');
    }
  });

  // The bare app origin 308-redirects to the marketing home page, which shows
  // pricing and an App Store link. A button that sends a non-subscriber there
  // is a route to another payment path (Play policy). Target the panel itself.
  it("the web action opens the authenticated panel, never the bare origin or a marketing/pricing page", () => {
    for (const source of [dashboard, companies]) {
      const target = source.match(/const WEB_DASHBOARD_URL = "([^"]+)";/)?.[1] ?? "";
      expect(target).toBe("https://app.braavolabs.com/dashboard");
      const url = new URL(target);
      expect(url.hostname).toBe("app.braavolabs.com");
      expect(url.pathname).not.toBe("/");
      expect(target).not.toMatch(/pricing|billing|plans?|subscribe|www\./i);
    }
  });

  it("the new note exists in every locale, translated, and never points to another store or payment route (Play policy)", () => {
    setLocale("en", { persist: false });
    const english = t("empty.workspaceDescNoPlan");
    expect(english).not.toBe("empty.workspaceDescNoPlan");
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const text = t("empty.workspaceDescNoPlan");
      expect(text, locale).not.toBe("empty.workspaceDescNoPlan");
      expect(text, locale).not.toMatch(/iOS|App Store|Google Play|Play Store|\{\w+\}|https?:\/\//i);
      if (locale !== "en") expect(text, locale).not.toBe(english);
    }
  });
});
