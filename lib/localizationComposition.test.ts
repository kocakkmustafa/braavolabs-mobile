import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import PT_BR from "./locales/pt-BR";
import JA from "./locales/ja";
import { EXTERNAL_DICTIONARIES } from "./testing/localeCatalogues";
import * as localeRegistry from "./localeRegistry";
import * as localePlural from "./localePlural";
import * as requestLocale from "./requestLocale";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function compile(relative: string) {
  return ts.transpileModule(readFileSync(resolve(process.cwd(), relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: false, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" },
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
      const locale = name.replace("./locales/", "");
      if (locale in EXTERNAL_DICTIONARIES) return { default: EXTERNAL_DICTIONARIES[locale as keyof typeof EXTERNAL_DICTIONARIES] };
      if (name === "./localeRegistry") return localeRegistry;
      if (name === "./localePlural") return localePlural;
      if (name === "./locales/pt-BR") return { default: PT_BR };
      if (name === "./locales/ja") return { default: JA };
      if (name === "./format") return { setFormatLocaleAccessor: vi.fn() };
      if (name === "./requestLocale") return requestLocale;
      if (name === "./phoneProofCopy") return { connectPhoneText: () => null };
      if (name === "./refusal") return { requestRefusal: () => null };
      if (name === "react-native") return { I18nManager: direction, Platform: { OS: "ios" } };
      if (name === "@react-native-async-storage/async-storage") return { default: storage };
      if (name === "react") return { useSyncExternalStore: () => undefined };
      throw new Error(`Unexpected i18n boundary ${name}`);
    },
  });
  return { language: exports, storage, direction, startTimer, clearTimer, expireStorage: () => { for (const callback of [...timers.values()]) callback(); } };
}

describe("new handoff-based localization qualification", () => {
  it.each(localeRegistry.SUPPORTED_LOCALES)("saved %s takes priority over the engine locale without re-persisting it", async locale => {
    const h = languageRuntime(Promise.resolve(locale), "en-US");
    await h.language.initI18n();
    expect(h.language.getLocale()).toBe(locale);
    expect(requestLocale.getRequestLocale()).toBe(locale);
    expect(h.storage.getItem).toHaveBeenCalledWith("braavolabs:locale");
    expect(h.storage.setItem).not.toHaveBeenCalled();
    expect(h.direction.forceRTL).toHaveBeenLastCalledWith(locale === "ar");
    expect(h.language.t("approvals.handoffNeedsAttention")).not.toBe("approvals.handoffNeedsAttention");
  });

  it.each([[null, "tr-TR", "tr"], ["invalid", "ar-SA", "ar"], [null, "ja-JP", "ja"], [null, "pt-BR", "pt-BR"], ["es", "en-US", "es-419"], ["invalid", "ko-KR", "ko"], ["invalid", "nl-NL", "en"]])("invalid or absent saved value %s falls back from %s to %s", async (stored, engine, expected) => {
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

  it("the iOS source metadata matches all fourteen registry locales without changing privacy or OAuth declarations", () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), "app.json"), "utf8"));
    expect(config.expo.ios.infoPlist.CFBundleLocalizations).toEqual(["tr", "en", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"]);
    const h = languageRuntime(Promise.resolve(null));
    expect(config.expo.ios.infoPlist.CFBundleLocalizations).toEqual([...h.language.SUPPORTED_LOCALES]);
    expect(config.expo.ios.infoPlist.CFBundleLocalizations.every((locale: string) => h.language.SUPPORTED_LOCALES.includes(locale))).toBe(true);
    expect(config.expo.ios.infoPlist.CFBundleURLTypes).toEqual([{ CFBundleURLSchemes: ["braavolabs"] }]);
    expect(config.expo.ios.infoPlist.ITSAppUsesNonExemptEncryption).toBe(false);
  });
});

type Element = { type: unknown; props?: Record<string, unknown>; children: unknown[] };
const followCrashConsent = vi.fn();
const cleanKeptMedia = vi.fn();

function rootHarness(localeReady: Promise<void>, os = "web") {
  const ensureIapReady = vi.fn().mockResolvedValue("READY");
  const silentRestoreAtStartup = vi.fn().mockResolvedValue(undefined);
  const takeUpPurchaseAtStartup = vi.fn().mockResolvedValue(undefined);
  const takeUpPurchase = vi.fn().mockResolvedValue(false);
  const listeners = new Set<(state: string) => void>();
  const effects: Array<{ deps: unknown[]; cleanup?: () => void }> = [];
  const values: unknown[] = [];
  let stateIndex = 0, effectIndex = 0, mounted = true;
  const lateWrites: unknown[] = [];
  let scheduled: Array<() => void> = [];
  let auth = { hydrated: true, sessionGeneration: 1, user: { id: "A" }, tenantId: "t-A", token: "A" };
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
    "react-native": { AppState: { addEventListener: (_: string, heard: (state: string) => void) => { listeners.add(heard); return { remove: () => listeners.delete(heard) }; } }, Platform: { OS: os }, Pressable: "Pressable", Text: "Text", View: "View" },
    "../lib/iap": { ensureIapReady },
    "../lib/silentRestore": { silentRestoreAtStartup, takeUpPurchaseAtStartup, takeUpPurchase },
    "expo-router": { Stack: Object.assign(() => undefined, { Screen: "Screen" }) },
    "expo-splash-screen": { preventAutoHideAsync: vi.fn().mockResolvedValue(undefined), hideAsync: hide },
    "expo-font": { useFonts: () => [true, null] },
    "../lib/personalExport": { cleanInterruptedExports: vi.fn() },
    "../lib/keptMediaFile": { cleanKeptMedia },
    "../lib/phoneTimeZone": { createTimeZoneSync: () => async () => {} },
    "../lib/i18n": { initI18n: () => localeReady, t: (key: string) => key },
    "../lib/useReducedMotion": { useReducedMotion: () => true },
    "../lib/appearanceStore": { useAppearanceStore: appearance },
    "../lib/store": { useAppStore: (select: (state: typeof auth) => unknown) => select(auth) },
    "../lib/useTheme": { useTheme: () => ({ colors: { background: "#111" }, isDark: true }) },
    "../lib/observability": { captureException: vi.fn() },
    "../lib/crashReports": { followCrashConsent },
    "react-native-gesture-handler": { GestureHandlerRootView: "GestureHandlerRootView" },
    "react-native-safe-area-context": { SafeAreaProvider: "SafeAreaProvider" },
    "expo-status-bar": { StatusBar: "StatusBar" },
    "expo-notifications": { setBadgeCountAsync: vi.fn().mockResolvedValue(undefined) },
    "../components/FindingBanner": { FindingBanner: "FindingBanner" },
    "../components/PhoneInstallation": {},
    "../lib/installAlertQueue": {},
    "../components/ClosedAccountNotice": { ClosedAccountNotice: "ClosedAccountNotice" },
    "../components/OpenMessageNotice": { OpenMessageNotice: "OpenMessageNotice" },
    "../components/HomeWidget": { HomeWidgetSync: "HomeWidgetSync" },
  };
  runInNewContext(compile("app/_layout.tsx"), {
    exports, console,
    element: (type: unknown, props: Record<string, unknown>, ...children: unknown[]) => ({ type, props, children }),
    require: (name: string) => {
      if (name in boundary) return boundary[name];
      if (["../lib/aiConsentDecision", "../global.css", "../lib/usePushNotifications", "../lib/api", "../lib/store", "../components/AIConsentSheet", "../components/BackgroundShield", "@expo-google-fonts/geist", "@expo-google-fonts/geist-mono"].includes(name) || name.endsWith(".ttf")) return {};
      throw new Error(`Unexpected root boundary ${name}`);
    },
  });
  return {
    hide, lateWrites, ensureIapReady, silentRestoreAtStartup, takeUpPurchaseAtStartup, takeUpPurchase, appState: (state: string) => listeners.forEach(heard => heard(state)), changeAuth: (next: Partial<typeof auth>) => { auth = { ...auth, ...next }; },
    render: () => { stateIndex = 0; effectIndex = 0; scheduled = []; const tree = exports.default() as Element; for (const effect of scheduled) effect(); return tree; },
    unmount: () => { mounted = false; for (const effect of effects) effect?.cleanup?.(); },
  };
}

describe("actual root source waits for locale hydration", () => {
  it("follows the crash report choice from the start of the app", () => {
    followCrashConsent.mockClear();
    rootHarness(Promise.resolve());
    expect(followCrashConsent).toHaveBeenCalledTimes(1);
    // Files a force quit left behind are removed when the app starts.
    expect(cleanKeptMedia).toHaveBeenCalled();
  });

  it("starts silent revalidation on authenticated iOS hydration and new sessions, never on bearer rotation", async () => {
    const h = rootHarness(Promise.resolve(), "ios");
    h.changeAuth({ hydrated: false });
    h.render();
    expect(h.ensureIapReady).toHaveBeenCalledWith("ios");
    expect(h.silentRestoreAtStartup).not.toHaveBeenCalled();
    h.changeAuth({ hydrated: true });
    h.render();
    h.changeAuth({ token: "rotated-A" });
    h.render();
    // The purchase begun here goes first; both read the store and must not run at once.
    expect(h.takeUpPurchaseAtStartup.mock.calls).toEqual([["ios"]]);
    expect(h.silentRestoreAtStartup).not.toHaveBeenCalled();
    await flush();
    expect(h.silentRestoreAtStartup.mock.calls).toEqual([["ios"]]);
    h.changeAuth({ sessionGeneration: 2, user: { id: "B" }, tenantId: "t-B", token: "B" });
    h.render(); await flush();
    expect(h.silentRestoreAtStartup).toHaveBeenCalledTimes(2);
    expect(h.ensureIapReady).toHaveBeenCalledOnce();
  });

  it("asks for a late purchase at every return to the app, only while somebody is signed in", async () => {
    const h = rootHarness(Promise.resolve(), "ios");
    h.changeAuth({ hydrated: false });
    h.render();
    h.appState("active");
    expect(h.takeUpPurchase).not.toHaveBeenCalled();
    h.changeAuth({ hydrated: true });
    h.render(); await flush();
    h.appState("background");
    expect(h.takeUpPurchase).not.toHaveBeenCalled();
    h.appState("active");
    expect(h.takeUpPurchase.mock.calls).toEqual([["ios"]]);
    h.unmount();
    h.appState("active");
    expect(h.takeUpPurchase).toHaveBeenCalledOnce();
  });

  it("auth hydration hides retained navigation and owner changes replace its key without bearer resets", async () => {
    const h = rootHarness(Promise.resolve());
    h.changeAuth({ hydrated: false });
    h.render(); await flush();
    expect(h.render().type).toBe("View");
    h.changeAuth({ hydrated: true });
    function ownerKey(node: Element): unknown {
      if (typeof node.type === "function" && node.type.name === "RootStack") return node.props?.key;
      for (const child of node.children) {
        if (child && typeof child === "object" && "children" in child) {
          const found = ownerKey(child as Element);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    }
    const first = ownerKey(h.render());
    expect(first).toBeDefined();
    h.changeAuth({ token: "rotated-A" }); expect(ownerKey(h.render())).toBe(first);
    h.changeAuth({ sessionGeneration: 2, user: { id: "B" }, tenantId: "t-B" });
    expect(ownerKey(h.render())).not.toBe(first);
  });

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
