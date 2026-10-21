/** Real API/store adapters. Network and secure storage are deterministic synthetic boundaries. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
const disk = vi.hoisted(() => new Map<string, string>());
const vault = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn() }));
vi.mock("./secureStorage", () => ({ secureStorage: vault }));
let client: typeof import("./api");
let store: typeof import("./store");
let fetchSpy: ReturnType<typeof vi.fn>;
let sequence = 0;
function jwt(label: string, session?: string) {
  const pushSessionId = session ?? `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
  return `synthetic.${Buffer.from(JSON.stringify({ label, pushSessionId })).toString("base64url")}.synthetic`;
}
function login(label: string) {
  const token = jwt(label);
  store.useAppStore.getState().setAuth(token, `tenant-${label}`, { id: label, email: `${label}@example.invalid`, name: label }, token);
  return token;
}
const payload = { token: "ExponentPushToken[synthetic]", platform: "ios", deviceName: null, osVersion: null };
const response = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const posts = () => fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/devices/push-token") && call[1].method === "POST");
const deletes = () => fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/devices/push-session"));
const revisions = () => posts().map(call => JSON.parse(call[1].body).revision);
beforeEach(async () => {
  vi.resetModules(); disk.clear(); sequence = 0;
  vault.getItem.mockReset().mockImplementation(async (key: string) => disk.get(key) ?? null);
  vault.setItem.mockReset().mockImplementation(async (key: string, value: string) => { disk.set(key, value); });
  fetchSpy = vi.fn(async (_url: string, options: RequestInit) => response({ success: true, revision: JSON.parse(String(options.body ?? "{}")).revision }));
  vi.stubGlobal("fetch", fetchSpy);
  client = await import("./api"); store = await import("./store"); await store.useAppStore.persist.rehydrate();
});
afterEach(() => { client.setApiRefreshHook(null); client.setAuthSessionAccessor(null); client.setOfflineModeAccessor(null); vi.unstubAllGlobals(); });
describe("production push authority adapters", () => {
  it("reserves a durable revision before the exported API can dispatch", async () => {
    const token = login("A"); const write = deferred<void>();
    vault.setItem.mockImplementation(async (key: string, value: string) => { if (key.startsWith("braavolabs-push-revision")) await write.promise; disk.set(key, value); });
    const registration = client.api.registerPushToken(token, payload); await flush(); expect(posts()).toHaveLength(0);
    write.resolve(); await expect(registration).resolves.toEqual({ success: true, revision: 1 }); expect(revisions()).toEqual([1]);
  });
  it("keeps login and ordinary app requests usable when secure revision persistence fails", async () => {
    const token = login("A"); vault.setItem.mockImplementation(async (key: string) => { if (key.startsWith("braavolabs-push-revision")) throw Error("synthetic keychain failure"); });
    await expect(client.api.registerPushToken(token, payload)).rejects.toThrow("synthetic keychain failure"); expect(posts()).toHaveLength(0);
    expect(store.useAppStore.getState().token).toBe(token); await expect(client.apiFetch("/users/me", { token })).resolves.toMatchObject({ success: true });
  });
  it("does not silently reset a malformed persisted counter", async () => {
    const token = login("A"); vault.getItem.mockImplementation(async (key: string) => key.startsWith("braavolabs-push-revision") ? "broken" : null);
    await expect(client.api.registerPushToken(token, payload)).rejects.toThrow(); expect(posts()).toHaveLength(0);
  });
  it("blocks legacy push authority while leaving login and app state intact", async () => {
    store.useAppStore.getState().setAuth("legacy", "tenant-A", { id: "A", email: "A@example.invalid", name: null }, "legacy-refresh");
    await expect(client.api.registerPushToken("legacy", payload)).rejects.toMatchObject({ status: 428 }); expect(posts()).toHaveLength(0);
    await client.apiFetch("/users/me", { token: "legacy" }); expect(store.useAppStore.getState().token).toBe("legacy");
  });
  it.each([{ success: false, revision: 1 }, { success: true, revision: 999 }, { success: true }])("does not report a nonmatching ACK as registered: %j", async ack => {
    const token = login("A"); fetchSpy.mockResolvedValueOnce(response(ack));
    await expect(client.api.registerPushToken(token, payload)).resolves.toEqual({ success: false });
    await expect(client.api.updatePushLocale(token, payload.token, "tr")).resolves.toEqual({ success: false }); expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
  it("increments durable revisions on repeated explicit registration", async () => {
    const token = login("A"); await client.api.registerPushToken(token, payload); await client.api.registerPushToken(token, payload); expect(revisions()).toEqual([1, 2]);
  });
  it("keeps a restored same-session login usable and resumes its durable counter", async () => {
    const token = login("A"); await client.api.registerPushToken(token, payload);
    await store.useAppStore.persist.rehydrate();
    await expect(client.api.registerPushToken(token, payload)).resolves.toEqual({ success: true, revision: 2 });
    expect(revisions()).toEqual([1, 2]); expect(deletes()).toHaveLength(0);
  });
  it("retries a transport failure with the exact same body and revision", async () => {
    const token = login("A"); fetchSpy.mockRejectedValueOnce(Error("synthetic network failure"));
    await expect(client.api.registerPushToken(token, payload)).resolves.toEqual({ success: true, revision: 1 });
    expect(revisions()).toEqual([1, 1]); expect(posts()[0][1].body).toBe(posts()[1][1].body);
    await client.api.registerPushToken(token, payload); expect(revisions()).toEqual([1, 1, 2]);
  });
  it("does not automatically retry a server stale-order rejection", async () => {
    const token = login("A"); fetchSpy.mockResolvedValueOnce(response({ error: "stale" }, 409));
    await expect(client.api.registerPushToken(token, payload)).rejects.toMatchObject({ status: 409 }); expect(revisions()).toEqual([1]);
  });
  it("cancels A during durable reservation and still allows B registration", async () => {
    const a = login("A"); const write = deferred<void>(); let held = false;
    vault.setItem.mockImplementation(async (key: string, value: string) => { if (key.startsWith("braavolabs-push-revision") && !held) { held = true; await write.promise; } disk.set(key, value); });
    const old = client.api.registerPushToken(a, payload).catch(() => ({ success: false })); await flush(); const b = login("B");
    const next = client.api.registerPushToken(b, payload); write.resolve(); expect(await old).toEqual({ success: false }); expect(await next).toEqual({ success: true, revision: 1 });
    expect(posts()).toHaveLength(1); expect(posts()[0][1].headers.Authorization).toBe(`Bearer ${b}`);
  });
  it.each([false, true])("a delayed A POST cannot override B locally (late failure=%s)", async fail => {
    const a = login("A"); const late = deferred<ReturnType<typeof response>>(); fetchSpy.mockImplementationOnce(() => late.promise);
    const old = client.api.registerPushToken(a, payload); await flush(); const b = login("B"); await client.api.registerPushToken(b, payload);
    if (fail) late.reject(Error("late A failure")); else late.resolve(response({ success: true, revision: 1 }));
    expect(await old).toEqual({ success: false }); expect(store.useAppStore.getState().token).toBe(b);
    await client.api.updatePushLocale(b, payload.token, "tr"); const last = fetchSpy.mock.calls.at(-1)!; expect(JSON.parse(last[1].body)).toEqual({ token: payload.token, locale: "tr", revision: 1 });
    expect(deletes()).toHaveLength(1); expect(fetchSpy.mock.calls.some(call => String(call[0]).endsWith("/auth/logout"))).toBe(false);
  });
  it("revokes logout immediately even before any Expo token exists", async () => {
    const a = login("A"); store.useAppStore.getState().clearAuth(); await flush(); expect(deletes()).toHaveLength(1);
    expect(deletes()[0][1].headers.Authorization).toBe(`Bearer ${a}`); expect(JSON.parse(deletes()[0][1].body)).toEqual({ refreshToken: a });
    expect(store.useAppStore.getState().token).toBeNull();
  });
  it("retires the previous signed session on fresh same-user login", async () => {
    const a = login("A"); const a2 = login("A"); await flush(); expect(deletes()).toHaveLength(1);
    expect(deletes()[0][1].headers.Authorization).toBe(`Bearer ${a}`); expect(a2).not.toBe(a); await client.api.registerPushToken(a2, payload);
    await expect(client.api.registerPushToken(a, payload)).rejects.toMatchObject({ status: 428 });
  });
  it("preserves accepted authority and revisions across same-session bearer rotation", async () => {
    const a = login("A"); await client.api.registerPushToken(a, payload); const sid = JSON.parse(Buffer.from(a.split(".")[1], "base64url").toString()).pushSessionId;
    const rotated = jwt("A-rotated", sid); store.useAppStore.setState({ token: rotated, refreshToken: rotated });
    await client.api.registerPushToken(rotated, payload); expect(revisions()).toEqual([1, 2]); expect(deletes()).toHaveLength(0);
  });
  it("uses captured refresh proof without ever refreshing into B during cleanup", async () => {
    const a = login("A"); const refresh = vi.fn().mockResolvedValue(jwt("B")); client.setApiRefreshHook(refresh);
    fetchSpy.mockResolvedValueOnce(response({ error: "old credential" }, 401));
    await expect(client.api.revokePushSession(a, "captured-old-refresh")).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled(); expect(JSON.parse(deletes()[0][1].body)).toEqual({ refreshToken: "captured-old-refresh" });
  });
  it("keeps the latest accepted revision when duplicate requests finish in reverse order", async () => {
    const a = login("A"); const late = deferred<ReturnType<typeof response>>(); fetchSpy.mockImplementationOnce(() => late.promise);
    const first = client.api.registerPushToken(a, payload); await flush(); await expect(client.api.registerPushToken(a, payload)).resolves.toEqual({ success: true, revision: 2 });
    late.resolve(response({ success: true, revision: 1 })); await expect(first).resolves.toEqual({ success: false });
    await client.api.updatePushLocale(a, payload.token, "tr"); expect(JSON.parse(fetchSpy.mock.calls.at(-1)![1].body).revision).toBe(2);
  });
});
