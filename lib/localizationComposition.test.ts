import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function compile(relative: string) {
  return ts.transpileModule(readFileSync(resolve(process.cwd(), relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" },
  }).outputText;
}

// Execute the actual i18n module with controlled storage, native and Intl
// boundaries. These are source/runtime logic checks, not device checks.
function languageRuntime(storageResult: Promise<string | null>, deviceLocale = "en-US") {
  const storage = { getItem: vi.fn(() => storageResult), setItem: vi.fn().mockResolvedValue(undefined) };
  const direction = { allowRTL: vi.fn(), forceRTL: vi.fn() };
  const exports: Record<string, any> = {};
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const startTimer = vi.fn((callback: () => void, _delay: number) => { timers.set(++timerId, callback); return timerId; });
  const clearTimer = vi.fn((id: number) => { timers.delete(id); });
  runInNewContext(compile("lib/i18n.ts"), {
    setTimeout: startTimer, clearTimeout: clearTimer,
    exports,
    Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ locale: deviceLocale }) }) },
    require: (name: string) => {
      if (name === "react-native") return { I18nManager: direction, Platform: { OS: "ios" } };
      if (name === "@react-native-async-storage/async-storage") return { default: storage };
      if (name === "react") return { useSyncExternalStore: () => undefined };
      throw new Error(`Unexpected i18n boundary ${name}`);
    },
  });
  return { language: exports, storage, direction, startTimer, clearTimer, expireStorage: () => { for (const callback of [...timers.values()]) callback(); } };
}

describe("new handoff-based localization qualification", () => {
  it.each(["en", "tr", "es", "de", "fr", "ar"])("saved %s takes priority over the engine locale without re-persisting it", async locale => {
    const h = languageRuntime(Promise.resolve(locale), "en-US");
    await h.language.initI18n();
    expect(h.language.getLocale()).toBe(locale);
    expect(h.storage.getItem).toHaveBeenCalledWith("braavolabs:locale");
    expect(h.storage.setItem).not.toHaveBeenCalled();
    expect(h.direction.forceRTL).toHaveBeenLastCalledWith(locale === "ar");
    expect(h.language.t("approvals.handoffNeedsAttention")).not.toBe("approvals.handoffNeedsAttention");
  });

  it.each([[null, "tr-TR", "tr"], ["invalid", "ar-SA", "ar"], [null, "ja-JP", "en"]])("invalid or absent saved value %s falls back from %s to %s", async (stored, engine, expected) => {
    const h = languageRuntime(Promise.resolve(stored), engine!);
    await h.language.initI18n();
    expect(h.language.getLocale()).toBe(expected);
    expect(h.storage.setItem).not.toHaveBeenCalled();
  });

  it("a failed storage read still resolves a supported engine locale", async () => {
    const pending = deferred<string | null>();
    const h = languageRuntime(pending.promise, "fr-FR");
    const boot = h.language.initI18n();
    pending.reject(new Error("synthetic storage failure"));
    await boot;
    expect(h.language.getLocale()).toBe("fr");
  });

  it("a stalled storage bridge falls back after its bounded wait and ignores its later result", async () => {
    const pending = deferred<string | null>();
    const h = languageRuntime(pending.promise, "tr-TR");
    let settled = false;
    const boot = h.language.initI18n().then(() => { settled = true; });
    h.expireStorage(); await flush();
    expect(settled).toBe(true);
    expect(h.startTimer).toHaveBeenCalledWith(expect.any(Function), 2000);
    expect(h.language.getLocale()).toBe("tr");
    await boot;
    pending.resolve("ar"); await flush();
    expect(h.language.getLocale()).toBe("tr");
    expect(h.clearTimer).toHaveBeenCalledOnce();
  });

  it.each(["tr", "invalid", null])("late stored %s never overwrites a newer explicit selection", async stored => {
    const pending = deferred<string | null>();
    const h = languageRuntime(pending.promise, "en-US");
    const boot = h.language.initI18n();
    h.language.setLocale("ar");
    pending.resolve(stored);
    await boot;
    expect(h.language.getLocale()).toBe("ar");
    expect(h.storage.setItem).toHaveBeenCalledExactlyOnceWith("braavolabs:locale", "ar");
    expect(h.direction.forceRTL).toHaveBeenLastCalledWith(true);
  });

  it("an older overlapping init cannot replace a locale resolved by a newer init", async () => {
    const older = deferred<string | null>();
    const newer = deferred<string | null>();
    const h = languageRuntime(older.promise);
    h.storage.getItem.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const first = h.language.initI18n();
    const second = h.language.initI18n();
    newer.resolve("de"); await second;
    older.resolve("tr"); await first;
    expect(h.language.getLocale()).toBe("de");
  });

  it("the iOS source metadata declares EN/TR without changing privacy or OAuth declarations", () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), "app.json"), "utf8"));
    expect(config.expo.ios.infoPlist.CFBundleLocalizations).toEqual(["en", "tr"]);
    const h = languageRuntime(Promise.resolve(null));
    expect(config.expo.ios.infoPlist.CFBundleLocalizations.every((locale: string) => h.language.SUPPORTED_LOCALES.includes(locale))).toBe(true);
    expect(config.expo.ios.infoPlist.CFBundleURLTypes).toEqual([{ CFBundleURLSchemes: ["braavolabs"] }]);
    expect(config.expo.ios.infoPlist.ITSAppUsesNonExemptEncryption).toBe(false);
  });
});

type Element = { type: unknown; children: unknown[] };
function rootHarness(localeReady: Promise<void>) {
  const effects: Array<{ deps: unknown[]; cleanup?: () => void }> = [];
  const values: unknown[] = [];
  let stateIndex = 0, effectIndex = 0, mounted = true;
  const lateWrites: unknown[] = [];
  let scheduled: Array<() => void> = [];
  const hide = vi.fn().mockResolvedValue(undefined);
  const exports: Record<string, any> = {};
  const appearance = Object.assign((select: (state: { hydrated: boolean }) => unknown) => select({ hydrated: true }), { getState: () => ({ hydrate: vi.fn() }) });
  const hooks = {
    useState: (initial: unknown) => {
      const slot = stateIndex++;
      if (!(slot in values)) values[slot] = initial;
      return [values[slot], (next: unknown) => { if (!mounted) lateWrites.push(next); values[slot] = next; }];
    },
    useEffect: (setup: () => void | (() => void), deps: unknown[]) => {
      const slot = effectIndex++;
      const old = effects[slot];
      if (!old || deps.length !== old.deps.length || deps.some((v, i) => !Object.is(v, old.deps[i]))) {
        scheduled.push(() => { old?.cleanup?.(); effects[slot] = { deps, cleanup: setup() || undefined }; });
      }
    },
  };
  const boundary: Record<string, any> = {
    "react": hooks,
    "react-native": { AppState: { addEventListener: () => ({ remove: vi.fn() }) }, Platform: { OS: "web" }, Pressable: "Pressable", Text: "Text", View: "View" },
    "expo-router": { Stack: Object.assign(() => undefined, { Screen: "Screen" }) },
    "expo-splash-screen": { preventAutoHideAsync: vi.fn().mockResolvedValue(undefined), hideAsync: hide },
    "expo-font": { useFonts: () => [true, null] },
    "../lib/i18n": { initI18n: () => localeReady, t: (key: string) => key },
    "../lib/appearanceStore": { useAppearanceStore: appearance },
    "../lib/useTheme": { useTheme: () => ({ colors: { background: "#111" }, isDark: true }) },
    "../lib/observability": { initObservability: vi.fn().mockResolvedValue(undefined), captureException: vi.fn() },
    "react-native-gesture-handler": { GestureHandlerRootView: "GestureHandlerRootView" },
    "react-native-safe-area-context": { SafeAreaProvider: "SafeAreaProvider" },
    "expo-status-bar": { StatusBar: "StatusBar" },
    "expo-notifications": { setBadgeCountAsync: vi.fn().mockResolvedValue(undefined) },
  };
  runInNewContext(compile("app/_layout.tsx"), {
    exports, console,
    element: (type: unknown, _props: unknown, ...children: unknown[]) => ({ type, children }),
    require: (name: string) => {
      if (name in boundary) return boundary[name];
      if (["../global.css", "../lib/usePushNotifications", "../lib/iap", "../lib/api", "../lib/store", "../components/AIConsentSheet", "../components/BackgroundShield", "@expo-google-fonts/inter", "@expo-google-fonts/space-grotesk"].includes(name) || name.endsWith(".ttf")) return {};
      throw new Error(`Unexpected root boundary ${name}`);
    },
  });
  return {
    hide, lateWrites,
    render: () => { stateIndex = 0; effectIndex = 0; scheduled = []; const tree = exports.default() as Element; for (const effect of scheduled) effect(); return tree; },
    unmount: () => { mounted = false; for (const effect of effects) effect?.cleanup?.(); },
  };
}

describe("actual root source waits for locale hydration", () => {
  it("does not reveal the app or hide its splash while the saved locale read is pending", async () => {
    const pending = deferred<void>();
    const h = rootHarness(pending.promise);
    expect(h.render().type).toBe("View");
    expect(h.hide).not.toHaveBeenCalled();
    pending.resolve(); await flush();
    expect(h.render().type).toBe("GestureHandlerRootView");
    expect(h.hide).toHaveBeenCalledOnce();
    h.unmount();
  });

  it("locale read failure still permits a fallback boot instead of leaving the splash indefinitely", async () => {
    const pending = deferred<void>();
    const h = rootHarness(pending.promise);
    expect(h.render().type).toBe("View");
    pending.reject(new Error("synthetic locale init failure")); await flush();
    expect(h.render().type).toBe("GestureHandlerRootView");
    expect(h.hide).toHaveBeenCalledOnce();
    h.unmount();
  });

  it("an unmounted root suppresses a late locale hydration state update", async () => {
    const pending = deferred<void>();
    const h = rootHarness(pending.promise);
    h.render(); h.unmount();
    pending.resolve(); await flush();
    expect(h.lateWrites).toEqual([]);
    expect(h.hide).not.toHaveBeenCalled();
  });
});
