import { afterEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ native: null as any }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => store.native }));
vi.mock("./iap", () => ({ acquireIapOperation: () => {}, releaseIapOperation: () => {}, isIapVerifyResponse: () => false, legacyRestorePlanForProduct: () => null }));
vi.mock("./api", () => ({ api: {}, ApiError: class extends Error {} }));

import { parseSeatView, seatChoice, teamSeatsEnabled } from "./teamSeats";
import { buySeats, readSeatOffers, readStoreChains, seatStoreSupported } from "./teamSeatsNative";

const PRODUCT = "com.braavolabs.team.monthly";
const view = (more = {}) => ({ state: "not-team", capacity: 0, stripeQuantity: null, unrecordedPlan: false, teamPurchases: 0, members: [{ id: "A", seat: "none", purchaser: false }], ...more });
afterEach(() => { store.native = null; vi.unstubAllEnvs(); vi.useRealTimers(); });

it("is off unless the build says exactly 1, and only on the iPhone", () => {
  for (const value of [undefined, "", "0", "true", " 1"]) {
    vi.stubEnv("EXPO_PUBLIC_TEAM_SEATS", value);
    expect(teamSeatsEnabled("ios")).toBe(false);
  }
  vi.stubEnv("EXPO_PUBLIC_TEAM_SEATS", "1");
  expect(teamSeatsEnabled("ios")).toBe(true);
  expect(teamSeatsEnabled("android")).toBe(false);
});

describe("The server's answer", () => {
  it("without the members belongs to someone who may not manage seats", () => {
    expect(parseSeatView({ state: "team-active", capacity: 3 })).toBeNull();
  });
  it.each([null, {}, view({ state: "TEAM" }), view({ capacity: "3" }), view({ capacity: -1 }), view({ stripeQuantity: undefined }), view({ unrecordedPlan: undefined }), view({ teamPurchases: undefined }), view({ members: [{ id: "A" }] })])(
    "that cannot be read is never guessed: %j", raw => { expect(() => parseSeatView(raw)).toThrow(); });
  it("keeps an unknown number unknown", () => {
    const seen = parseSeatView(view({ state: "team-active", capacity: null, members: [{ id: "A", seat: "active", purchaser: true }] }))!;
    expect(seen.capacity).toBeNull();
  });
});

it("a big team is offered at most what the App Store sells, a lone owner at least a group", () => {
  const members = Array.from({ length: 140 }, (_, i) => ({ id: String(i), seat: "none", purchaser: false }));
  expect(seatChoice(parseSeatView(view({ members }))!, [], "0", null)).toMatchObject({ kind: "buy", suggested: 100 });
  expect(seatChoice(parseSeatView(view())!, [], "A", null)).toMatchObject({ kind: "buy", suggested: 2 });
});

describe("The store module", () => {
  it("is missing in an older binary: no price, no history, no purchase", async () => {
    expect(seatStoreSupported()).toBe(false);
    expect(await readSeatOffers([PRODUCT])).toEqual([]);
    await expect(readStoreChains()).rejects.toThrow();
    expect(await buySeats(PRODUCT, 3)).toEqual({ outcome: "refused" });
  });
  it("one unreadable history row fails the whole read; an offer without a price is dropped", async () => {
    store.native = {
      chains: async () => [{ transactionId: "1", productId: PRODUCT, active: true }, { productId: PRODUCT }],
      offers: async () => [{ productId: PRODUCT, period: "monthly", tiers: [{ from: 1, price: "" }], totals: ["x"] }],
    };
    await expect(readStoreChains()).rejects.toThrow();
    expect(await readSeatOffers([PRODUCT])).toEqual([]);
  });
  it.each([undefined, {}, { outcome: "purchased" }, { outcome: "purchased", transactionId: "", productId: PRODUCT }])(
    "an answer to a purchase that cannot be read is unknown, never nothing: %j", async answer => {
      store.native = { purchase: async () => answer };
      expect(await buySeats(PRODUCT, 3)).toEqual({ outcome: "unknown" });
    });
  it("a store that never answers a read ends after 20 seconds", async () => {
    vi.useFakeTimers();
    store.native = { chains: () => new Promise(() => {}) };
    const read = expect(readStoreChains()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(20_000);
    await read;
  });
});
