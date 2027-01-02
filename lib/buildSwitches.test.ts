import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { expo } from "../app.json";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, AppState: { addEventListener: () => ({ remove() {} }) }, NativeModules: {}, I18nManager: {} }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-notifications", () => ({ setNotificationHandler: () => {} }));
vi.mock("expo-device", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("./store", () => ({}));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("expo-localization", () => ({ getLocales: () => [] }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));

const configure = require("../app.config.js");
const { SWITCHES, RELEASED } = configure as { SWITCHES: string[]; RELEASED: string[] };
// Addresses, client ids and ways to test, not features.
const SETTINGS = ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_ENV", "EXPO_PUBLIC_MOCK", "EXPO_PUBLIC_SENTRY_DSN", "EXPO_PUBLIC_USE_RN_FETCH",
  "EXPO_PUBLIC_GITHUB_CLIENT_ID", "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID", "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID"];
// The switches that were constants in the code before.
const CONSTANTS: [string, string, () => Promise<object>][] = [
  ["EXPO_PUBLIC_APPROVAL_PUSH_DETAIL", "APPROVAL_PUSH_DETAIL", () => import("./approvalTarget")],
  ["EXPO_PUBLIC_PHONE_APPROVAL_SESSIONS", "PHONE_APPROVAL_SESSIONS", () => import("./approvalPhone")],
  ["EXPO_PUBLIC_PAIRING_INTAKE", "PAIRING_INTAKE", () => import("./pairingIntake")],
  ["EXPO_PUBLIC_PAIRING_SCAN", "PAIRING_SCAN", () => import("./pairingScan")],
  ["EXPO_PUBLIC_TRUSTED_DEVICES", "TRUSTED_DEVICES", () => import("./trustedDevices")],
  ["EXPO_PUBLIC_APPROVAL_FRAMES", "APPROVAL_FRAMES", () => import("./decisionQueueConfig")],
  ["EXPO_PUBLIC_RUN_COST_CONSENT", "RUN_COST_CONSENT_PHONE", () => import("./decisionQueueConfig")],
  ["EXPO_PUBLIC_MEMORY_ASK", "MEMORY_ASK", () => import("./memoryAsk")],
  ["EXPO_PUBLIC_MEMORY_CONSENT", "MEMORY_API", () => import("./memoryApi")],
  ["EXPO_PUBLIC_MEMORY_CONSENT", "MEMORY_CONSENT_PREVIEW", () => import("./memoryConsent")],
  ["EXPO_PUBLIC_MEMORY_CONSENT", "SAVED_MEMORY_READ", () => import("./savedMemory")],
  ["EXPO_PUBLIC_MEMORY_EDIT", "SAVED_MEMORY_EDIT", () => import("./memoryEdit")],
  ["EXPO_PUBLIC_MEMORY_EDIT_RECOVERY", "MEMORY_EDIT_RECOVERY", () => import("./memoryRecovery")],
  ["EXPO_PUBLIC_SCHEDULE_FAILURE_PAUSE", "SHOW_SCHEDULE_FAILURE_PAUSE", () => import("./pipelines")],
  ["EXPO_PUBLIC_RUN_COST_ATTRIBUTION", "RUN_COST_ATTRIBUTION", () => import("./costSources")],
  ["EXPO_PUBLIC_MEMBER_PROVIDER_KEYS", "MEMBER_PROVIDER_KEYS", () => import("./memberProviderKeys")],
  ["EXPO_PUBLIC_APPROVAL_EXPIRY_HISTORY", "APPROVAL_EXPIRY_HISTORY", () => import("./approvalTarget")],
  ["EXPO_PUBLIC_NOTIFICATION_TOOLS", "NOTIFICATION_TOOLS", () => import("./notifications")],
  ["EXPO_PUBLIC_PLAYBOOKS", "PLAYBOOKS_PHONE", () => import("./decisionQueueConfig")],
  ["EXPO_PUBLIC_RUN_LOCATION", "RUN_LOCATION", () => import("./api")],
  ["EXPO_PUBLIC_SCHEDULE_LOCATION", "SCHEDULE_LOCATION", () => import("./scheduleDisclosure")],
  ["EXPO_PUBLIC_HOME_WIDGET", "HOME_WIDGET", () => import("./homeWidget")],
  ["EXPO_PUBLIC_LOCK_STATUS", "LOCK_STATUS", () => import("./lockStatus")],
  ["EXPO_PUBLIC_WATCH_DECISIONS", "WATCH_DECISIONS", () => import("./watchDecision")],
  ["EXPO_PUBLIC_WATCH_DECISIONS", "WATCH_ONE_TAP", () => import("./watchOneTapFlag")],
];
const NATIVE = [
  ["withHomeWidget", "EXPO_PUBLIC_HOME_WIDGET"],
  ["withLockStatus", "EXPO_PUBLIC_LOCK_STATUS"],
  ["withPhoneKey", "EXPO_PUBLIC_PAIRING_INTAKE"],
  ["withWatchStatus", "EXPO_PUBLIC_WATCH_DECISIONS"],
];

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("__DEV__", false);
  for (const name of [...SWITCHES, "EAS_BUILD_PROFILE", "EAS_BUILD_PLATFORM", "EXPO_PUBLIC_ENV", "EXPO_PUBLIC_MOCK", "GOOGLE_SERVICES_JSON"]) {
    vi.stubEnv(name, undefined);
  }
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const opened = (config: { plugins: unknown[] }) => (config.plugins as [string, { enabled?: boolean }][])
  .filter(p => Array.isArray(p) && p[1]?.enabled === true).map(p => p[0]);

it.each(CONSTANTS)("%s opens %s only with the exact value 1", async (name, constant, load) => {
  for (const value of [undefined, "", "0", "true", "1"]) {
    vi.resetModules();
    vi.stubEnv(name, value);
    const loaded = await load() as Record<string, unknown>;
    expect(loaded[constant]).toBe(value === "1");
  }
});

it("outbound email is the one switch that opens with true, not with 1", async () => {
  for (const value of [undefined, "", "0", "1", "true"]) {
    vi.resetModules();
    vi.stubEnv("EXPO_PUBLIC_OUTBOUND_EMAIL", value);
    expect((await import("./draftPresentation")).OUTBOUND_EMAIL_UI_ENABLED).toBe(value === "true");
  }
});

it("without a value the native config is the plain one, with nothing added", () => {
  expect(configure({ config: expo })).toBe(expo);
  expect(opened(expo)).toEqual([]);
});

it.each(NATIVE)("%s comes into the build with %s and nothing else does", (plugin, name) => {
  vi.stubEnv(name, "1");
  vi.stubEnv("EXPO_PUBLIC_ENV", "development");
  const result = configure({ config: expo });
  expect(opened(result)).toEqual([`./plugins/${plugin}.cjs`]);
  expect(result.plugins).toHaveLength(expo.plugins.length);
  expect(opened(expo)).toEqual([]);
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  expect(opened(configure({ config: expo }))).toEqual([]);
});

it.each([["EAS_BUILD_PROFILE"], ["EXPO_PUBLIC_ENV"]])("a production build (%s) with a switch set by mistake fails with its name", key => {
  expect(RELEASED).toEqual([]);
  vi.stubEnv(key, "production");
  vi.stubEnv("EAS_BUILD_PLATFORM", "ios");
  expect(configure({ config: expo })).toBe(expo);
  for (const name of SWITCHES) {
    for (const value of ["1", "true"]) {
      vi.stubEnv(name, value);
      expect(() => configure({ config: expo })).toThrow(new Error(`A production build must not set ${name}`));
    }
    vi.stubEnv(name, "0");
    expect(configure({ config: expo })).toBe(expo);
    vi.stubEnv(name, undefined);
  }
});

it.each([undefined, "", "prod", "Production", "staging"])("a build that says it is %s cannot open a switch", env => {
  vi.stubEnv("EXPO_PUBLIC_ENV", env);
  expect(configure({ config: expo })).toBe(expo);
  vi.stubEnv("EXPO_PUBLIC_WATCH_DECISIONS", "1");
  expect(() => configure({ config: expo })).toThrow("Set EXPO_PUBLIC_ENV to development or preview to open EXPO_PUBLIC_WATCH_DECISIONS");
});

it("a preview build may open a switch", () => {
  vi.stubEnv("EAS_BUILD_PROFILE", "preview");
  vi.stubEnv("EXPO_PUBLIC_ENV", "preview");
  vi.stubEnv("EXPO_PUBLIC_PLAYBOOKS", "1");
  expect(() => configure({ config: expo })).not.toThrow();
});

it("every switch the app reads is on the list, and the list names no other", () => {
  const read = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")) {
        for (const [, name] of readFileSync(file, "utf8").matchAll(/process\.env\.(EXPO_PUBLIC_[A-Z0-9_]+)/g)) read.add(name);
      }
    }
  };
  for (const dir of ["app", "components", "lib"]) walk(dir);
  expect([...read].filter(name => !SETTINGS.includes(name)).sort()).toEqual([...SWITCHES].sort());
});
