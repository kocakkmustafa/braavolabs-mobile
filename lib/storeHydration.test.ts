import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setImmediate } from "node:timers/promises";

const native = vi.hoisted(() => ({
  getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn(),
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: "device-only",
}));
const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("expo-secure-store", () => native);
vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

let client: typeof import("./api");
let app: typeof import("./store");
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function savedA() {
  return JSON.stringify({ state: {
    token: "A", refreshToken: "refresh-A", tenantId: "tenant-A",
    user: { id: "A", email: "A@example.invalid", name: "Saved A" },
    chatMessages: [{ id: "A", role: "assistant", text: "saved-private-A", at: 1 }],
    aiConsentAt: "saved-consent-A", consentSheetVisible: false,
    offlineMode: true, approvalsOnPhone: false, reduceMotionPref: true,
    // An older/invalid persisted counter cannot select a runtime generation.
    sessionGeneration: 999,
  }, version: 0 });
}
function freshAuth(owner: "A" | "B", token = owner) {
  app.useAppStore.getState().setAuth(token, `tenant-${owner}`, {
    id: owner, email: `${owner}@example.invalid`, name: `Fresh ${owner}`,
  }, `fresh-refresh-${owner}`);
  app.useAppStore.getState().setChatMessages([{ id: owner, role: "assistant", text: `fresh-private-${owner}`, at: 2 }]);
  app.useAppStore.getState().setAiConsentAt(`fresh-consent-${owner}`);
  app.useAppStore.getState().setConsentSheetVisible(true);
}

// REAL secureStorage adapter -> createJSONStorage -> Zustand persist/store.
// Only Expo's native read/write boundary is controlled. Writes commit FIFO
// immediately; delayed read completion does not require reordered writes.
async function initialRead(initialDurable: string | null = savedA()) {
  const read = deferred<string | null>();
  let durable = initialDurable;
  native.getItemAsync.mockImplementationOnce(() => read.promise).mockImplementation(async () => durable);
  native.setItemAsync.mockImplementation(async (_key: string, value: string) => { durable = value; });
  native.deleteItemAsync.mockImplementation(async () => { durable = null; });
  client = await import("./api");
  app = await import("./store");
  expect(native.getItemAsync).toHaveBeenCalledExactlyOnceWith("braavolabs-auth", { keychainAccessible: "device-only" });
  expect(app.useAppStore.getState().hydrated).toBe(false);
  const finish = new Promise<void>(resolve => {
    const stop = app.useAppStore.persist.onFinishHydration(() => { stop(); resolve(); });
  });
  return { read, finish, durableState: () => durable === null ? null : JSON.parse(durable).state };
}

beforeEach(() => {
  vi.resetModules();
  native.getItemAsync.mockReset(); native.setItemAsync.mockReset(); native.deleteItemAsync.mockReset();
  platform.OS = "ios";
});
afterEach(() => {
  client?.setApiRefreshHook(null);
  client?.setAuthSessionAccessor(null);
  client?.setOfflineModeAccessor(null);
  vi.restoreAllMocks();
});

describe("SecureStore hydration retains the owner present when its read started", () => {
  it.each((["ios", "android"] as const).flatMap(os =>
    (["B login", "logout"] as const).map(boundary => ({ os, boundary }))))(
    "$os: late initial A read cannot undo $boundary or restore A's private data", async ({ os, boundary }) => {
      platform.OS = os;
      const hydration = await initialRead();
      if (boundary === "B login") freshAuth("B");
      else app.useAppStore.getState().clearAuth();
      app.useAppStore.getState().setOfflineMode(false);
      app.useAppStore.getState().setApprovalsOnPhone(true);
      app.useAppStore.getState().setReduceMotionPref(false);
      const expected = { ...app.useAppStore.getState(), hydrated: true };
      expect(hydration.durableState().token).toBe(boundary === "B login" ? "B" : null);
      hydration.read.resolve(savedA());
      await hydration.finish;
      expect(app.useAppStore.getState()).toEqual(expected);
      expect(app.useAppStore.persist.hasHydrated()).toBe(true);
      expect(hydration.durableState()).toMatchObject({ token: expected.token,
        user: expected.user, chatMessages: expected.chatMessages, aiConsentAt: expected.aiConsentAt,
        offlineMode: false, approvalsOnPhone: true, reduceMotionPref: false });
      expect(hydration.durableState()).not.toHaveProperty("sessionGeneration");
    });

  it("a late read cannot replace a new generation even when token/user/tenant are identical", async () => {
    const hydration = await initialRead();
    hydration.read.resolve(savedA());
    await hydration.finish;
    const late = deferred<string | null>();
    native.getItemAsync.mockImplementationOnce(() => late.promise);
    const pending = app.useAppStore.persist.rehydrate();
    const generation = app.useAppStore.getState().sessionGeneration;
    freshAuth("A", "A");
    expect(app.useAppStore.getState().sessionGeneration).toBe(generation + 1);
    const expected = app.useAppStore.getState();
    late.resolve(savedA());
    await pending;
    expect(app.useAppStore.getState()).toEqual(expected);
    expect(hydration.durableState()).toMatchObject({ token: "A", refreshToken: "fresh-refresh-A",
      user: { id: "A", name: "Fresh A" }, aiConsentAt: "fresh-consent-A" });
    expect(hydration.durableState().chatMessages[0].text).toBe("fresh-private-A");
  });

  it("normal initial hydration restores auth/private/device state and chooses a fresh runtime generation", async () => {
    const hydration = await initialRead();
    hydration.read.resolve(savedA());
    await hydration.finish;
    expect(app.useAppStore.getState()).toMatchObject({ token: "A", refreshToken: "refresh-A", tenantId: "tenant-A",
      user: { id: "A", name: "Saved A" }, aiConsentAt: "saved-consent-A", consentSheetVisible: false,
      offlineMode: true, approvalsOnPhone: false, reduceMotionPref: true, hydrated: true, sessionGeneration: 1 });
    expect(app.useAppStore.getState().chatMessages[0].text).toBe("saved-private-A");
    expect(hydration.durableState()).not.toHaveProperty("sessionGeneration");
    expect(app.useAppStore.persist.hasHydrated()).toBe(true);
    expect(typeof app.useAppStore.getState().setAuth).toBe("function");
  });

  it("an empty normal initial read completes in the anonymous default state", async () => {
    const hydration = await initialRead(null);
    hydration.read.resolve(null);
    await hydration.finish;
    expect(app.useAppStore.getState()).toMatchObject({ token: null, refreshToken: null, tenantId: null, user: null,
      chatMessages: [], aiConsentAt: null, hydrated: true, sessionGeneration: 1 });
    expect(app.useAppStore.persist.hasHydrated()).toBe(true);
    expect(hydration.durableState().token).toBeNull();
  });

  it.each(["anonymous", "B login"] as const)("a failed initial read marks hydrated and retains %s", async owner => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hydration = await initialRead();
    if (owner === "B login") freshAuth("B");
    const expected = { ...app.useAppStore.getState(), hydrated: true };
    hydration.read.reject(new Error("synthetic keychain read failure"));
    await vi.waitFor(() => expect(app.useAppStore.getState().hydrated).toBe(true));
    expect(app.useAppStore.getState()).toEqual(expected);
    expect(hydration.durableState().token).toBe(expected.token);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("a newer hydration read keeps its own start generation while Zustand discards the older read", async () => {
    const hydration = await initialRead();
    freshAuth("B");
    const storedB = JSON.stringify({ state: hydration.durableState(), version: 0 });
    const lateB = deferred<string | null>();
    native.getItemAsync.mockImplementationOnce(() => lateB.promise);
    const pending = app.useAppStore.persist.rehydrate();
    const generation = app.useAppStore.getState().sessionGeneration;
    lateB.resolve(storedB);
    await pending;
    expect(app.useAppStore.getState()).toMatchObject({ token: "B", sessionGeneration: generation + 1, hydrated: true,
      chatMessages: [{ id: "B", text: "fresh-private-B" }], aiConsentAt: "fresh-consent-B" });
    const expected = app.useAppStore.getState();
    hydration.read.resolve(savedA());
    await setImmediate();
    expect(app.useAppStore.getState()).toEqual(expected);
    expect(hydration.durableState().token).toBe("B");
  });
});

it("marks the stored crash reports for deletion on every yes and no, and keeps whose yes it was", async () => {
  const hydration = await initialRead(null);
  hydration.read.resolve(null);
  await hydration.finish;
  freshAuth("A");
  const store = app.useAppStore;
  expect(store.getState()).toMatchObject({ crashReportsBy: null, crashReportsStale: false });
  store.getState().setCrashReports(true);
  expect(store.getState()).toMatchObject({ crashReportsBy: "A", crashReportsStale: true });
  store.setState({ crashReportsStale: false });
  store.getState().clearAuth();
  expect(store.getState().crashReportsBy).toBe("A");
  freshAuth("A");
  store.getState().setCrashReports(false);
  expect(store.getState()).toMatchObject({ crashReportsBy: null, crashReportsStale: true });
});
