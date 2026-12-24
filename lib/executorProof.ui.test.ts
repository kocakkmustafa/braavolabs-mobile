import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// OTO-06: the real line with the real texts, over answers in the platform's form. Not a device test.
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "Pressable"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));

import { RunExecutorLine } from "../components/RunExecutorLine";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen } from "./screenMount";

let screen: ReturnType<typeof mountScreen> | undefined;
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); });
const shown = (run: object | null, fresh = true, computerLive = true) => {
  screen?.unmount();
  screen = mountScreen(() => createElement(RunExecutorLine, { run: run as never, fresh, computerLive }));
  return screen.texts().join("\n");
};
const settled = (successVerified: unknown, ...status: string[]) => ({ executorSettlement: { successVerified, steps: status.map(s => ({ status: s })) } });

describe("the computer behind a run", () => {
  it("shows nothing without the contract, before the read, or for somebody else's run", () => {
    for (const run of [null, { status: "RUNNING" }, { status: "COMPLETED" }, { status: "RUNNING", executorState: "none" }]) expect(shown(run)).toBe("");
  });
  it("a working run needs a fresh read; online needs the live assignment too", () => {
    const online = { status: "RUNNING", executionHost: "computer", executorState: "online" };
    expect(shown(online)).toBe("A computer is working on this step");
    expect(shown(online, true, false)).toBe("");
    expect(shown({ status: "RUNNING", executionHost: "unknown", executorState: "offline" }, true, false)).toBe("The computer cannot be reached right now");
    expect(shown({ status: "RUNNING", executorState: "offline" }, false, false)).toBe("");
  });
  it("finished is not proven, and a proof stays when the read gets old", () => {
    expect(shown({ status: "COMPLETED", ...settled(true, "succeeded") }, false, false)).toBe("Result proven by the computer");
    expect(shown({ status: "COMPLETED", ...settled(false, "unknown") })).toBe("Result not proven by the computer");
    expect(shown({ status: "FAILED", ...settled(false, "failed") })).toBe("");
    expect(shown({ status: "CANCELLED", ...settled(false, "unknown") })).toBe("Result not proven by the computer");
  });
  it.each(SUPPORTED_LOCALES)("%s has its own six texts", locale => {
    const keys = ["online", "offline", "revoked", "unverified", "proven", "notProven"].map(k => "executor." + k);
    setLocale("en", { persist: false });
    const en = keys.map(k => t(k as never));
    setLocale(locale, { persist: false });
    const own = keys.map(k => t(k as never));
    expect(new Set(own).size).toBe(6);
    own.forEach((text, i) => { expect(text).not.toBe(keys[i]); if (locale !== "en") expect(text).not.toBe(en[i]); });
  });
});
