import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
const storage = vi.hoisted(() => ({
  getItem: vi.fn().mockResolvedValue(null),
  setItem: vi.fn().mockResolvedValue(undefined),
  removeItem: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./secureStorage", () => ({ secureStorage: storage }));

let client: typeof import("./api");
let app: typeof import("./store");
let fetchSpy: ReturnType<typeof vi.fn>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function response(status: number, body: unknown = {}): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}
function auth(owner: "A" | "B", token = owner) {
  app.useAppStore.getState().setAuth(token, `tenant-${owner}`, {
    id: owner, email: `${owner}@example.invalid`, name: owner,
  }, `refresh-${owner}`);
}
function privateState(owner: "A" | "B") {
  app.useAppStore.getState().setAiConsentAt(`consent-${owner}`);
  app.useAppStore.getState().setConsentSheetVisible(true);
  app.useAppStore.getState().setChatMessages([{ id: owner, role: "assistant", text: `private-${owner}`, at: 1 }]);
}
function refreshed(owner: "A" | "B", tenantId = `tenant-${owner}`) {
  return { token: `${owner}-fresh`, refreshToken: `${owner}-refresh-next`,
    user: { id: owner, email: `${owner}@example.invalid`, name: `${owner} refreshed`, role: "OWNER" },
    tenant: { id: tenantId, name: tenantId, slug: tenantId, plan: "INDIVIDUAL" } };
}
function pathAt(index: number) {
  return new URL(String(fetchSpy.mock.calls[index][0])).pathname;
}
function tokenAt(index: number) {
  return (fetchSpy.mock.calls[index][1] as RequestInit).headers as Record<string, string>;
}
function settle<T>(promise: Promise<T>) {
  return promise.then(value => ({ value, error: undefined }), (error: unknown) => ({ value: undefined, error }));
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  client = await import("./api");
  app = await import("./store");
  await app.useAppStore.persist.rehydrate();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  auth("A");
  privateState("A");
});
afterEach(() => {
  client.setApiRefreshHook(null);
  client.setAuthSessionAccessor?.(null);
  client.setOfflineModeAccessor(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("real persisted Zustand session and REST boundary", () => {
  it.each([
    ["logout", "success"], ["logout", "failure"], ["B login", "success"], ["B login", "failure"],
    ["A re-login", "success"], ["A re-login", "failure"],
  ] as const)("ignores A refresh %s / %s after the session changes", async (boundary, outcome) => {
    const refresh = deferred<Response>();
    fetchSpy.mockResolvedValueOnce(response(401)).mockImplementationOnce(() => refresh.promise);
    const pending = settle(client.api.me("A"));
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(pathAt(1)).toContain("/auth/refresh");
    app.useAppStore.getState().clearAuth();
    if (boundary === "B login") { auth("B"); privateState("B"); }
    if (boundary === "A re-login") { auth("A"); privateState("A"); }
    const expected = app.useAppStore.getState();
    refresh.resolve(outcome === "success" ? response(200, refreshed("A")) : response(401));
    const result = await pending;
    const current = app.useAppStore.getState();
    expect([current.token, current.refreshToken, current.tenantId, current.user]).toEqual([
      expected.token, expected.refreshToken, expected.tenantId, expected.user,
    ]);
    expect([current.chatMessages, current.aiConsentAt, current.consentSheetVisible]).toEqual([
      expected.chatMessages, expected.aiConsentAt, expected.consentSheetVisible,
    ]);
    expect(result.error).toMatchObject({ name: "SessionChangedError" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it.each(["DELETE", "IAP"] as const)("does not refresh or replay an old A %s 401 with B's token", async kind => {
    const original = deferred<Response>();
    fetchSpy.mockImplementationOnce(() => original.promise).mockResolvedValue(response(200, refreshed("B")));
    const pending = settle<unknown>(kind === "DELETE" ? client.api.deleteAccount("A") : client.api.verifyIap("A", {
      provider: "apple", receipt: "synthetic-transaction", productId: "com.braavolabs.individual.monthly",
    }));
    auth("B"); privateState("B");
    original.resolve(response(401));
    const result = await pending;
    expect(fetchSpy.mock.calls.map((_, index) => tokenAt(index).Authorization)).toEqual(["Bearer A"]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(tokenAt(0).Authorization).toBe("Bearer A");
    expect(app.useAppStore.getState().token).toBe("B");
    expect(app.useAppStore.getState().chatMessages[0].text).toBe("private-B");
    expect(result.error).toMatchObject({ name: "SessionChangedError" });
  });

  it("keeps decisions in memory across rotation but isolates every new login", async () => {
    const original = app.getTabDecisions();
    original.inFlight.add("synthetic-pending");
    original.commit("synthetic-settled");
    fetchSpy.mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, refreshed("A")))
      .mockResolvedValueOnce(response(200, { id: "A" }));
    await client.api.me("A");
    expect(app.useAppStore.getState().token).toBe("A-fresh");
    expect(app.getTabDecisions()).toBe(original);
    expect(storage.setItem.mock.calls.at(-1)![1]).not.toMatch(/synthetic-(pending|settled)/);
    auth("A");
    const next = app.getTabDecisions();
    expect(next).not.toBe(original);
    expect(next.inFlight.size).toBe(0);
    expect(next.settled.size).toBe(0);
    next.commit("synthetic-settled");
    auth("B");
    expect(app.getTabDecisions().settled.size).toBe(0);
    const other = app.getTabDecisions();
    app.useAppStore.getState().clearAuth();
    expect(app.getTabDecisions()).not.toBe(other);
  });

  it("shares one refresh across two same-session 401s and replays each request once", async () => {
    const generation = app.useAppStore.getState().sessionGeneration;
    const refresh = deferred<Response>();
    fetchSpy.mockImplementation((url: string, options: RequestInit) => {
      if (url.endsWith("/auth/refresh")) return refresh.promise;
      const bearer = (options.headers as Record<string, string>).Authorization;
      return Promise.resolve(response(bearer === "Bearer A" ? 401 : 200, { id: "A" }));
    });
    const first = client.api.me("A");
    const second = client.api.billingUsage("A");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
    refresh.resolve(response(200, refreshed("A")));
    await Promise.all([first, second]);
    expect(fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/auth/refresh"))).toHaveLength(1);
    expect(fetchSpy.mock.calls.map((_, index) => tokenAt(index).Authorization).filter(Boolean)).toEqual([
      "Bearer A", "Bearer A", "Bearer A-fresh", "Bearer A-fresh",
    ]);
    expect(app.useAppStore.getState().chatMessages[0].text).toBe("private-A");
    expect(app.useAppStore.getState().aiConsentAt).toBe("consent-A");
    expect(app.useAppStore.getState().sessionGeneration).toBe(generation);
  });

  it("retiring a workflow does not cancel a sibling request sharing the refresh", async () => {
    const refresh = deferred<Response>();
    let active = true;
    fetchSpy.mockImplementation((url: string, options: RequestInit) => {
      if (url.endsWith("/auth/refresh")) return refresh.promise;
      const bearer = (options.headers as Record<string, string>).Authorization;
      return Promise.resolve(response(bearer === "Bearer A" ? 401 : 200, { id: "A" }));
    });
    const run = settle(client.api.triggerRun("A", "p", undefined, { canReplayAfterRefresh: () => active }));
    const me = client.api.me("A");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
    active = false;
    refresh.resolve(response(200, refreshed("A")));
    expect((await run).error).toMatchObject({ status: 401 });
    await expect(me).resolves.toMatchObject({ id: "A" });
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes("/pipelines/p/run?once="))).toHaveLength(1);
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith("/auth/refresh"))).toHaveLength(1);
    expect(tokenAt(3).Authorization).toBe("Bearer A-fresh");
  });

  it("preserves canonical cached user and tenant when a refresh omits optional snapshots", async () => {
    fetchSpy.mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, { token: "A-fresh", refreshToken: "refresh-next" }))
      .mockResolvedValueOnce(response(200));
    await client.api.me("A");
    expect(app.useAppStore.getState()).toMatchObject({ token: "A-fresh", refreshToken: "refresh-next",
      user: { id: "A", name: "A" }, tenantId: "tenant-A", aiConsentAt: "consent-A" });
    expect(app.useAppStore.getState().chatMessages[0].text).toBe("private-A");
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("uses the already rotated token for a late same-session 401 without another refresh", async () => {
    const late = deferred<Response>();
    let refreshCalls = 0;
    fetchSpy.mockImplementationOnce(() => late.promise)
      .mockImplementation((url: string, options: RequestInit) => {
        if (url.endsWith("/auth/refresh")) {
          refreshCalls++;
          return Promise.resolve(refreshCalls === 1 ? response(200, refreshed("A")) : response(401));
        }
        const bearer = (options.headers as Record<string, string>).Authorization;
        return Promise.resolve(response(bearer === "Bearer A" ? 401 : 200, { id: "A" }));
      });
    const pending = settle(client.api.me("A"));
    await client.api.billingUsage("A");
    late.resolve(response(401));
    const result = await pending;
    expect(fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/auth/refresh"))).toHaveLength(1);
    expect(tokenAt(fetchSpy.mock.calls.length - 1).Authorization).toBe("Bearer A-fresh");
    expect(result).toEqual({ value: { id: "A" }, error: undefined });
  });

  it("keeps a native IAP callback's captured token valid within its rotated session", async () => {
    fetchSpy.mockImplementation((url: string, options: RequestInit) => {
      if (url.endsWith("/auth/refresh")) return Promise.resolve(response(200, refreshed("A")));
      const bearer = (options.headers as Record<string, string>).Authorization;
      return Promise.resolve(response(bearer === "Bearer A" ? 401 : 200));
    });
    await client.api.me("A");
    await client.api.verifyIap("A", {
      provider: "apple", receipt: "synthetic-delayed-event", productId: "com.braavolabs.individual.monthly",
    });
    expect(fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/auth/refresh"))).toHaveLength(1);
    expect(fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/billing/iap/verify"))).toHaveLength(2);
    expect(tokenAt(fetchSpy.mock.calls.length - 1).Authorization).toBe("Bearer A-fresh");
  });

  it("forgets A's rotated token lineage before any delayed IAP event can dispatch in B", async () => {
    fetchSpy.mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, refreshed("A")))
      .mockResolvedValueOnce(response(200));
    await client.api.me("A");
    auth("B");
    await expect(client.api.verifyIap("A", {
      provider: "apple", receipt: "synthetic-old-event", productId: "com.braavolabs.individual.monthly",
    })).rejects.toMatchObject({ name: "SessionChangedError" });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(app.useAppStore.getState().token).toBe("B");
  });

  it("keeps B's refresh pending when the older A refresh finishes", async () => {
    const aRefresh = deferred<Response>();
    const bRefresh = deferred<Response>();
    fetchSpy.mockImplementation((url: string, options: RequestInit) => {
      if (url.endsWith("/auth/refresh")) {
        const owner = JSON.parse(String(options.body)).refreshToken;
        return owner === "refresh-A" ? aRefresh.promise : bRefresh.promise;
      }
      const bearer = (options.headers as Record<string, string>).Authorization;
      return Promise.resolve(response(bearer?.endsWith("-fresh") ? 200 : 401));
    });
    const a = settle(client.api.me("A"));
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    auth("B"); privateState("B");
    const b1 = client.api.me("B");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(4));
    aRefresh.resolve(response(200, refreshed("A")));
    expect((await a).error).toMatchObject({ name: "SessionChangedError" });
    const b2 = client.api.billingUsage("B");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(5));
    expect(fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/auth/refresh"))).toHaveLength(2);
    bRefresh.resolve(response(200, refreshed("B")));
    await Promise.all([b1, b2]);
    expect(app.useAppStore.getState().token).toBe("B-fresh");
    expect(app.useAppStore.getState().chatMessages[0].text).toBe("private-B");
    expect(fetchSpy).toHaveBeenCalledTimes(7);
  });

  it.each([0, 503])("preserves auth, consent and chat on refresh transport/server status %s", async status => {
    fetchSpy.mockResolvedValueOnce(response(401));
    if (status === 0) fetchSpy.mockRejectedValueOnce(new TypeError("offline"));
    else fetchSpy.mockResolvedValueOnce(response(status));
    await expect(client.api.me("A")).rejects.toMatchObject({ status: 401 });
    expect(app.useAppStore.getState()).toMatchObject({ token: "A", refreshToken: "refresh-A", aiConsentAt: "consent-A" });
    expect(app.useAppStore.getState().chatMessages[0].text).toBe("private-A");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("clears only the current session after authoritative refresh 401", async () => {
    fetchSpy.mockResolvedValueOnce(response(401)).mockResolvedValueOnce(response(401));
    await expect(client.api.me("A")).rejects.toBeInstanceOf(Error);
    expect(app.useAppStore.getState()).toMatchObject({ token: null, refreshToken: null, user: null,
      aiConsentAt: null, consentSheetVisible: false, chatMessages: [] });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("rejects an A 200 whose JSON finishes after B login", async () => {
    const body = deferred<unknown>();
    const json = vi.fn(() => body.promise);
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json });
    const pending = settle(client.api.me("A"));
    await vi.waitFor(() => expect(json).toHaveBeenCalledOnce());
    auth("B"); privateState("B");
    body.resolve({ id: "A", email: "private-A@example.invalid" });
    expect((await pending).error).toMatchObject({ name: "SessionChangedError" });
    expect(app.useAppStore.getState().user?.id).toBe("B");
  });

  it("fails stale-token dispatch before any new protected request", async () => {
    auth("B");
    await expect(client.api.deleteAccount("A")).rejects.toMatchObject({ name: "SessionChangedError" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps explicit old-token push cleanup and logout bound to A", async () => {
    auth("B"); privateState("B");
    fetchSpy.mockResolvedValueOnce(response(204)).mockResolvedValueOnce(response(200));
    await client.api.unregisterPushToken("A", "ExponentPushToken[synthetic]");
    await client.api.logout("A");
    expect(fetchSpy.mock.calls.map((_, index) => tokenAt(index).Authorization)).toEqual(["Bearer A", "Bearer A"]);
    expect(app.useAppStore.getState().token).toBe("B");
  });

  it("clears per-account data on login and tenant changes but retains device preferences", async () => {
    app.useAppStore.getState().setOfflineMode(true);
    app.useAppStore.getState().setApprovalsOnPhone(false);
    app.useAppStore.getState().setReduceMotionPref(true);
    auth("B");
    expect(app.useAppStore.getState()).toMatchObject({ chatMessages: [], aiConsentAt: null,
      consentSheetVisible: false, offlineMode: true, approvalsOnPhone: false, reduceMotionPref: true });
    privateState("B");
    fetchSpy.mockResolvedValueOnce(response(401)).mockResolvedValueOnce(response(200, refreshed("B", "tenant-new")));
    await expect(client.api.me("B")).rejects.toMatchObject({ name: "SessionChangedError" });
    expect(app.useAppStore.getState()).toMatchObject({ token: "B-fresh", tenantId: "tenant-new",
      chatMessages: [], aiConsentAt: null, consentSheetVisible: false, offlineMode: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("rechecks the offline gate after refresh and does not replay cloud AI", async () => {
    const refresh = deferred<Response>();
    fetchSpy.mockResolvedValueOnce(response(401)).mockImplementationOnce(() => refresh.promise);
    const pending = settle(client.api.cascade("A", "synthetic prompt"));
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    app.useAppStore.getState().setOfflineMode(true);
    refresh.resolve(response(200, refreshed("A")));
    expect((await pending).error).toMatchObject({ name: "OfflineBlockedError" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(app.useAppStore.getState().token).toBe("A-fresh");
  });

  it("does not persist the runtime session generation", () => {
    const previous = app.useAppStore.getState().sessionGeneration;
    auth("A");
    expect(app.useAppStore.getState().sessionGeneration).toBe(previous + 1);
    const saved = JSON.parse(storage.setItem.mock.calls.at(-1)![1]);
    expect(saved.state.token).toBe("A");
    expect(saved.state).not.toHaveProperty("sessionGeneration");
  });

  it("detaches a replaced refresh hook and preserves its new pending promise", async () => {
    const old = deferred<string | null>();
    const fresh = deferred<string | null>();
    const oldHook = vi.fn(() => old.promise);
    const freshHook = vi.fn(() => fresh.promise);
    fetchSpy.mockImplementation((_url: string, options: RequestInit) => {
      const bearer = (options.headers as Record<string, string>).Authorization;
      return Promise.resolve(response(bearer === "Bearer A" ? 401 : 200));
    });
    client.setApiRefreshHook(oldHook);
    const first = client.api.me("A");
    await vi.waitFor(() => expect(oldHook).toHaveBeenCalledOnce());
    client.setApiRefreshHook(freshHook);
    const second = client.api.me("A");
    await vi.waitFor(() => expect(freshHook).toHaveBeenCalledOnce());
    old.resolve("A-old-hook");
    await first;
    const third = client.api.billingUsage("A");
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(4));
    expect(freshHook).toHaveBeenCalledOnce();
    fresh.resolve("A-new-hook");
    await Promise.all([second, third]);
    expect(freshHook).toHaveBeenCalledOnce();
  });
});
