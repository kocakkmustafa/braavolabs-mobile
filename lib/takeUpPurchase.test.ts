import { beforeEach, expect, it, vi } from "vitest";

// Who may ask for a take-up, and when: at a start once, at every return to the app, one look at a time.
const session = vi.hoisted(() => ({ now: { token: "t" as string | null, userId: "anna" as string | null, tenantId: "t-anna" as string | null, generation: 1 } }));
const iap = vi.hoisted(() => ({ takeUpOpenPurchase: vi.fn(), recheckOwnedApplePurchases: vi.fn() }));
vi.mock("./iap", () => iap);
vi.mock("./iapConfig", () => ({ SILENT_RESTORE_ENABLED: false }));
vi.mock("./store", () => ({
  getAuthSessionSnapshot: () => ({ ...session.now }), isAuthSessionCurrent: (s: { generation: number }) => s.generation === session.now.generation,
  useAppStore: { getState: () => ({ hydrated: true, offlineMode: false, token: session.now.token }) },
}));

let mod: typeof import("./silentRestore");
beforeEach(async () => {
  vi.resetModules();
  iap.takeUpOpenPurchase.mockReset().mockResolvedValue(true);
  session.now = { token: "t", userId: "anna", tenantId: "t-anna", generation: 1 };
  mod = await import("./silentRestore");
});

it("looks once per sign-in at the start, and again at every return", async () => {
  await mod.takeUpPurchaseAtStartup("ios");
  await mod.takeUpPurchaseAtStartup("ios");
  expect(iap.takeUpOpenPurchase).toHaveBeenCalledOnce();
  expect(iap.takeUpOpenPurchase.mock.calls[0]!.slice(0, 2)).toEqual(["ios", { tenantId: "t-anna", userId: "anna" }]);
  expect(await mod.takeUpPurchase("ios")).toBe(true);
  expect(await mod.takeUpPurchase("android")).toBe(true);
  expect(iap.takeUpOpenPurchase).toHaveBeenCalledTimes(3);
});

it("two who ask at once share one look; another person gets their own", async () => {
  let answer!: (value: boolean) => void;
  iap.takeUpOpenPurchase.mockReturnValueOnce(new Promise<boolean>(done => { answer = done; }));
  const first = mod.takeUpPurchase("ios");
  const second = mod.takeUpPurchase("ios");
  const currentToken = iap.takeUpOpenPurchase.mock.calls[0]![2] as () => string | null;
  expect(currentToken()).toBe("t");
  session.now = { token: "b", userId: "ben", tenantId: "t-ben", generation: 2 };
  expect(currentToken()).toBeNull();
  expect(await mod.takeUpPurchase("ios")).toBe(true);
  expect(iap.takeUpOpenPurchase).toHaveBeenCalledTimes(2);
  answer(false);
  expect(await Promise.all([first, second])).toEqual([false, false]);
});

it("who waits for it waits only so long; the look goes on", async () => {
  let answer!: (value: boolean) => void;
  iap.takeUpOpenPurchase.mockReturnValueOnce(new Promise<boolean>(done => { answer = done; }));
  expect(await mod.takeUpPurchase("ios", 5)).toBe(false);
  const later = mod.takeUpPurchase("ios");
  answer(true);
  expect(await later).toBe(true);
  expect(iap.takeUpOpenPurchase).toHaveBeenCalledOnce();
});

it("asks nothing without a person, on the web, and survives a broken store", async () => {
  expect(await mod.takeUpPurchase("web")).toBe(false);
  session.now = { token: null, userId: null, tenantId: null, generation: 3 };
  expect(await mod.takeUpPurchase("ios")).toBe(false);
  expect(iap.takeUpOpenPurchase).not.toHaveBeenCalled();
  session.now = { token: "t", userId: "anna", tenantId: "t-anna", generation: 4 };
  iap.takeUpOpenPurchase.mockRejectedValueOnce(new Error("store"));
  expect(await mod.takeUpPurchase("ios")).toBe(false);
});
