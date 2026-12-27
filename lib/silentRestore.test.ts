import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./secureStorage", () => ({
  secureStorage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
const native = vi.hoisted(() => ({
  initConnection: vi.fn(), purchaseUpdatedListener: vi.fn(), purchaseErrorListener: vi.fn(),
  getAvailablePurchases: vi.fn(), finishTransaction: vi.fn(), requestPurchase: vi.fn(),
  restorePurchases: vi.fn(), syncIOS: vi.fn(),
}));
vi.mock("expo-iap", () => native);

const productId = "com.braavolabs.individual.monthly";
const originalTransactionId = "12345678901234567890";
const purchase = {
  platform: "ios", store: "apple", environmentIOS: "Production", purchaseState: "purchased",
  originalTransactionIdentifierIOS: originalTransactionId, transactionId: "999",
  purchaseToken: "private-jws", productId,
};
const reply = (status: number, outcome: string) => ({
  ok: status >= 200 && status < 300, status, json: async () => ({ outcome }),
});
const fetchSpy = vi.fn();
const pkg = { productId, identifier: productId, priceLabel: "", period: "monthly", tier: "INDIVIDUAL" } as const;
let explicitPurchases = 0;
let app: typeof import("./store");
let iap: typeof import("./iap");
let start: typeof import("./silentRestore").silentRestoreAtStartup;

function login(id = "A") {
  app.useAppStore.getState().setAuth(id, "tenant-" + id, { id, email: id + "@example.invalid", name: id }, "refresh-" + id);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  explicitPurchases = 0;
  vi.doMock("./iapConfig", () => ({ ANDROID_IAP_ENABLED: false, SILENT_RESTORE_ENABLED: true }));
  vi.stubGlobal("__DEV__", false);
  vi.stubGlobal("fetch", fetchSpy);
  fetchSpy.mockResolvedValue(reply(200, "restored"));
  native.initConnection.mockResolvedValue(true);
  native.getAvailablePurchases.mockResolvedValue([purchase]);
  app = await import("./store");
  await app.useAppStore.persist.rehydrate();
  login();
  iap = await import("./iap");
  start = (await import("./silentRestore")).silentRestoreAtStartup;
});

afterEach(() => {
  vi.doUnmock("./iapConfig");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  expect(native.finishTransaction).not.toHaveBeenCalled();
  expect(native.requestPurchase).toHaveBeenCalledTimes(explicitPurchases);
  expect(native.restorePurchases).not.toHaveBeenCalled();
  expect(native.syncIOS).not.toHaveBeenCalled();
});

describe("iOS startup revalidation against the real session and REST client", () => {
  it("ships disabled even when the existing launch connection is ready", async () => {
    vi.resetModules();
    vi.doUnmock("./iapConfig");
    expect((await import("./iapConfig")).SILENT_RESTORE_ENABLED).toBe(false);
    app = await import("./store");
    await app.useAppStore.persist.rehydrate();
    login();
    await (await import("./iap")).ensureIapReady("ios");
    await (await import("./silentRestore")).silentRestoreAtStartup("ios");
    expect(native.getAvailablePurchases).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never submits Apple identifiers to a development LAN host", async () => {
    vi.resetModules();
    vi.stubEnv("EXPO_PUBLIC_API_URL", "http://127.0.0.1/api/v1");
    vi.stubEnv("EXPO_PUBLIC_ENV", "development");
    app = await import("./store");
    await app.useAppStore.persist.rehydrate();
    login();
    await (await import("./iap")).ensureIapReady("ios");
    await (await import("./silentRestore")).silentRestoreAtStartup("ios");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not initialize or retry StoreKit on its own", async () => {
    native.initConnection.mockResolvedValue(false);
    await iap.ensureIapReady("ios");
    await start("ios");
    expect(native.initConnection).toHaveBeenCalledOnce();
    expect(native.getAvailablePurchases).not.toHaveBeenCalled();
  });

  it.each(["android", "web", "debug", "offline", "unhydrated", "anonymous", "missing tenant"])(
    "does nothing for %s", async condition => {
      await iap.ensureIapReady("ios");
      if (condition === "debug") vi.stubGlobal("__DEV__", true);
      if (condition === "offline") app.useAppStore.getState().setOfflineMode(true);
      if (condition === "unhydrated") app.useAppStore.setState({ hydrated: false });
      if (condition === "anonymous") app.useAppStore.getState().clearAuth();
      if (condition === "missing tenant") app.useAppStore.setState({ tenantId: null });
      await start(condition === "android" || condition === "web" ? condition : "ios");
      expect(native.getAvailablePurchases).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it("waits for launch readiness, reads active Apple chains once and sends only the original ID and SKU", async () => {
    const ready = deferred<boolean>();
    native.initConnection.mockReturnValueOnce(ready.promise);
    const connection = iap.ensureIapReady("ios");
    native.getAvailablePurchases.mockResolvedValue([
      purchase, { ...purchase, transactionId: "1000" },
      ...[null, undefined, 42, "", "1\n", "１２３", "1".repeat(65)].map(id => ({ ...purchase, originalTransactionIdentifierIOS: id })),
      ...["other", "constructor", "com.braavolabs.enterprise.monthly"].map(productId => ({ ...purchase, productId })),
      { ...purchase, store: "google" }, { ...purchase, platform: "android" },
      { ...purchase, environmentIOS: "Sandbox" }, { ...purchase, purchaseState: "pending" },
      { ...purchase, revocationDateIOS: 1 }, { ...purchase, isUpgradedIOS: true },
    ].map((p, i) => i < 9 ? p : { ...p, originalTransactionIdentifierIOS: String(i) }));
    const attempts = Promise.all([start("ios"), start("ios")]);
    await vi.waitFor(() => expect(native.initConnection).toHaveBeenCalledOnce());
    expect(native.getAvailablePurchases).not.toHaveBeenCalled();
    ready.resolve(true);
    await Promise.all([connection, attempts]);
    app.useAppStore.setState({ token: "rotated" });
    await start("ios");
    expect(native.getAvailablePurchases.mock.calls).toEqual([[
      { onlyIncludeActiveItemsIOS: true, alsoPublishToEventListenerIOS: false },
    ]]);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy).toHaveBeenCalledWith("https://api.braavolabs.com/api/v1/billing/iap/restore-owned", expect.objectContaining({
      method: "POST", headers: expect.objectContaining({ Authorization: "Bearer A" }),
      body: JSON.stringify({ originalTransactionId, productId }),
    }));
    login("B");
    await start("ios");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][1].headers.Authorization).toBe("Bearer B");
  });

  it.each(["logout", "relogin", "new owner", "offline"])("stops after %s during enumeration", async boundary => {
    await iap.ensureIapReady("ios");
    const gate = deferred<unknown[]>();
    native.getAvailablePurchases.mockReturnValueOnce(gate.promise);
    const run = start("ios");
    await vi.waitFor(() => expect(native.getAvailablePurchases).toHaveBeenCalledOnce());
    if (boundary === "offline") app.useAppStore.getState().setOfflineMode(true);
    else if (boundary === "logout") app.useAppStore.getState().clearAuth();
    else login(boundary === "relogin" ? "A" : "B");
    gate.resolve([purchase]);
    await run;
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not continue a previous account's scan after a delayed response", async () => {
    await iap.ensureIapReady("ios");
    native.getAvailablePurchases.mockResolvedValue([purchase, { ...purchase, originalTransactionIdentifierIOS: "2" }]);
    const response = deferred<unknown>();
    fetchSpy.mockReturnValueOnce(response.promise);
    const run = start("ios");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    login("B");
    response.resolve(reply(200, "restored"));
    await run;
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it.each([401, 404, 500, 200, 0])("stops on HTTP %i, malformed body or offline network without fallback or logging", async status => {
    await iap.ensureIapReady("ios");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    native.getAvailablePurchases.mockResolvedValue([purchase, { ...purchase, originalTransactionIdentifierIOS: "2" }]);
    if (status) fetchSpy.mockResolvedValueOnce(reply(status, "unexpected"));
    else fetchSpy.mockRejectedValueOnce(new Error("private-jws"));
    await start("ios");
    await start("ios");
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/billing\/iap\/restore-owned$/);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("continues after a skip with another mapped chain and uses the current same-session bearer", async () => {
    await iap.ensureIapReady("ios");
    native.getAvailablePurchases.mockResolvedValue([purchase, { ...purchase, productId: "com.braavolabs.pro.monthly", originalTransactionIdentifierIOS: "2" }]);
    fetchSpy.mockImplementationOnce(async () => {
      app.useAppStore.setState({ token: "rotated" });
      return reply(200, "skipped");
    });
    await start("ios");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][1].headers.Authorization).toBe("Bearer rotated");
  });

  it("releases a stalled native read without accepting late results", async () => {
    await iap.ensureIapReady("ios");
    const gate = deferred<unknown[]>();
    native.getAvailablePurchases.mockReturnValueOnce(gate.promise);
    vi.useFakeTimers();
    const run = start("ios");
    await vi.advanceTimersByTimeAsync(6000);
    await run;
    gate.resolve([purchase]);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    login("B");
    await start("ios");
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0][1].headers.Authorization).toBe("Bearer B");
  });

  it.each(["1", "true"])("skips the React Native fetch fallback (%s), which ignores redirect:error", async flag => {
    vi.stubEnv("EXPO_PUBLIC_USE_RN_FETCH", flag);
    await iap.ensureIapReady("ios");
    await start("ios");
    expect(native.getAvailablePurchases).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("recognizes historical Team yearly only for silent revalidation", async () => {
    await iap.ensureIapReady("ios");
    const yearly = "com.braavolabs.team.yearly";
    native.getAvailablePurchases.mockResolvedValue([{ ...purchase, productId: yearly }]);
    await start("ios");
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ originalTransactionId, productId: yearly });
    expect(fetchSpy.mock.calls[0][1].redirect).toBe("error");
    expect(iap.legacyRestorePlanForProduct(yearly)).toBeNull();
    expect(iap.NEW_SALE_SUBSCRIPTION_SKUS).toEqual([productId]);
  });

  it("lets explicit restore preempt a stalled silent read and preserves the foreground lock", async () => {
    await iap.ensureIapReady("ios");
    const stale = deferred<unknown[]>();
    const manual = deferred<unknown[]>();
    native.getAvailablePurchases.mockReturnValueOnce(stale.promise).mockReturnValueOnce(manual.promise);
    const run = start("ios");
    await vi.waitFor(() => expect(native.getAvailablePurchases).toHaveBeenCalledOnce());
    const restoring = iap.restorePurchases("A", "ios").catch(e => e);
    await vi.waitFor(() => expect(native.getAvailablePurchases).toHaveBeenCalledTimes(2));
    expect(native.getAvailablePurchases.mock.calls[1]).toEqual([{ alsoPublishToEventListenerIOS: false }]);
    await run;
    stale.resolve([purchase]);
    await expect(iap.purchasePackage("A", "ios", pkg)).rejects.toThrow("in progress");
    expect(fetchSpy).not.toHaveBeenCalled();
    manual.resolve([]);
    await expect(restoring).resolves.toMatchObject({ retryRequired: false });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/billing\/iap\/entitlement$/);
  });

  it("aborts silent transport for an explicit purchase, ignoring any late reply", async () => {
    await iap.ensureIapReady("ios");
    const replyGate = deferred<unknown>();
    const dispatch = deferred<void>();
    native.requestPurchase.mockReturnValueOnce(dispatch.promise);
    native.getAvailablePurchases.mockResolvedValue([purchase, { ...purchase, originalTransactionIdentifierIOS: "2" }]);
    fetchSpy.mockReturnValueOnce(replyGate.promise);
    const run = start("ios");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    const signal = fetchSpy.mock.calls[0][1].signal;
    // The purchase asks the store and the server whether this workspace already pays.
    native.getAvailablePurchases.mockResolvedValue([]);
    fetchSpy.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () =>
      url.endsWith("/billing/subscription") ? { plan: "MANUAL_REVIEW", subscription: null } : { effectiveTier: null } }));
    explicitPurchases++;
    const buying = iap.purchasePackage("A", "ios", pkg).catch(e => e);
    expect(signal.aborted).toBe(true);
    await run;
    await vi.waitFor(() => expect(native.requestPurchase).toHaveBeenCalledOnce());
    replyGate.resolve(reply(200, "restored"));
    await expect(iap.restorePurchases("A", "ios")).rejects.toThrow("in progress");
    native.purchaseErrorListener.mock.calls[0][0]({ productId, code: "user-cancelled", message: "cancelled" });
    dispatch.resolve();
    expect(await buying).toBeInstanceOf(Error);
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith("/restore-owned"))).toHaveLength(1);
  });

  it("cancels account A on switch, allows B immediately and never releases B via A's cleanup", async () => {
    await iap.ensureIapReady("ios");
    const response = deferred<unknown>();
    const next = deferred<unknown>();
    fetchSpy.mockReturnValueOnce(response.promise).mockReturnValueOnce(next.promise);
    const first = start("ios");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    login("B");
    const second = start("ios");
    expect(fetchSpy.mock.calls[0][1].signal.aborted).toBe(true);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(fetchSpy.mock.calls[1][1].headers.Authorization).toBe("Bearer B");
    response.resolve(reply(200, "restored"));
    await first;
    expect(fetchSpy.mock.calls[1][1].signal.aborted).toBe(false);
    app.useAppStore.getState().clearAuth();
    expect(fetchSpy.mock.calls[1][1].signal.aborted).toBe(true);
    next.resolve(reply(200, "restored"));
    await second;
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("leaves recovery available after native failure and yields to an existing manual restore", async () => {
    await iap.ensureIapReady("ios");
    login("B");
    native.getAvailablePurchases.mockRejectedValueOnce(new Error("store"));
    await start("ios");
    expect(fetchSpy).not.toHaveBeenCalled();
    native.getAvailablePurchases.mockResolvedValue([]);
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => ({ effectiveTier: null }) });
    const manual = iap.restorePurchases("B", "ios");
    login("C");
    await start("ios");
    await manual;
    expect(native.getAvailablePurchases).toHaveBeenCalledTimes(2);
    expect(native.getAvailablePurchases.mock.calls[1]).toEqual([{ alsoPublishToEventListenerIOS: false }]);
  });
});
