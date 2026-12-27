import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// EK4-04: the seats card with the real purchase code, api client, store and translations. The App Store is a synthetic
// native module and the server a synthetic fetch that keeps the platform's rules: only a verified purchase counts, a
// chain linked to another account answers 409, the switch off answers 404. No real purchase and not a device test.
const ui = vi.hoisted(() => ({ native: null as any, resume: [] as ((s: string) => void)[], said: [] as string[], notes: null as string | null }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => ui.native }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "Pressable", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: (_: string, f: any) => { ui.resume.push(f); return { remove: () => { ui.resume = ui.resume.filter(x => x !== f); } }; } },
  AccessibilityInfo: { announceForAccessibility: (m: string) => ui.said.push(m) }, NativeModules: {},
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async (key: string) => key === "braavolabs.open-purchases.v1" ? ui.notes : null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import { SeatsCard } from "../components/SeatsCard";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";
import { heldOutcomes, type SeatOutcome } from "./teamSeats";

const MONTHLY = "com.braavolabs.team.monthly", YEARLY = "com.braavolabs.team.yearly";
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const offer = (productId: string, period: string, each: number) => ({
  productId, period, tiers: [{ from: 1, price: `¤${each}` }], totals: Array.from({ length: 100 }, (_, i) => `¤${(i + 1) * each}`),
});
const outcome = (o: Exclude<SeatOutcome, "cancelled">) => t(`teamSeats.outcome.${o}`);

/** What the App Store holds for the Apple account of this phone, and what our server knows. */
let store: { chains: { transactionId: string; productId: string; active: boolean }[]; seats: number; answer: string | null; bought: { productId: string; seats: number }[]; finished: string[]; unreadable: boolean };
let server: {
  off: boolean; manages: boolean; tier: string; capacity: number | null; members: string[]; buyer: string | null; stripe: number | null;
  /** The count the server has not asked the store for yet. */
  late: boolean; offline: (path: string) => boolean; foreign: boolean; inactive: boolean;
  /** Apple does not tell the server the number right now. */
  uncounted: boolean;
  /** What a check of an old purchase answers instead, with its status. */
  check: { status: number; body?: object } | null;
  unrecorded: boolean;
  purchases?: number;
  /** A plan below Team, or one bought elsewhere. */
  paid: { effectiveTier: string | null; provider: string | null; hasManualReview?: boolean; manualReviewEnded?: boolean; paymentRetry?: string; storePlanPaused?: string } | null;
};
let requests: string[];
let other: boolean, visit: boolean, busy: boolean[];
let screen: ReturnType<typeof mountScreen> | null;

const seatsAnswer = () => server.manages ? {
  state: server.tier, capacity: server.capacity, stripeQuantity: server.stripe, unrecordedPlan: server.unrecorded, teamPurchases: server.purchases ?? (server.tier === "not-team" ? 0 : 1),
  members: server.members.map(id => ({ id, email: `${id}@example.invalid`, name: id, role: "MEMBER", seat: id === "A" ? "active" : "none", purchaser: id === server.buyer })),
} : { state: server.tier, capacity: server.capacity };
const count = () => { server.tier = "team-active"; server.capacity = store.seats; server.buyer = "A"; };

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth(randomUUID(), "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  ui.resume = []; ui.said = []; ui.notes = null; heldOutcomes.clear();
  store = { chains: [], seats: 0, answer: null, bought: [], finished: [], unreadable: false };
  server = { off: false, manages: true, tier: "not-team", capacity: 0, members: ["A", "B", "C"], buyer: null, stripe: null, late: false, offline: () => false, foreign: false, inactive: false, uncounted: false, check: null, unrecorded: false, paid: null };
  requests = []; other = false; visit = true; busy = []; screen = null;
  ui.native = {
    supported: true,
    offers: async (ids: string[]) => [offer(MONTHLY, "monthly", 7), offer(YEARLY, "yearly", 70)].filter(o => ids.includes(o.productId)),
    chains: async () => { if (store.unreadable) throw new Error("unverified"); return store.chains; },
    purchase: async (productId: string, seats: number) => {
      store.bought.push({ productId, seats });
      if (store.answer === "throws") throw new Error("lost");
      if (store.answer) return { outcome: store.answer };
      store.seats = seats;
      store.chains = [{ transactionId: "900", productId, active: true }];
      return { outcome: "purchased", transactionId: "900", productId };
    },
    finish: async (id: string) => { store.finished.push(id); },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    requests.push(`${init.method ?? "GET"} ${path}`);
    if (server.offline(path)) throw new TypeError("Network request failed");
    if (path === "/billing/iap/verify") {
      if (server.foreign) return reply({ error: "This purchase belongs to a different account" }, 409);
      if (server.check) return reply(server.check.body ?? { error: "no" }, server.check.status);
      const { productId } = JSON.parse(init.body);
      const chain = store.chains.find(c => c.productId === productId)!;
      if (!chain.active || server.inactive) return reply({ outcome: "inactive", providerStatus: "inactive", receiptTier: null, effectiveTier: null, expiresAt: null });
      if (!server.late) count(); else { server.tier = "team-active"; server.buyer = "A"; }
      return reply({ outcome: "granted", providerStatus: "active", receiptTier: "TEAM", effectiveTier: "TEAM", expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
    }
    if (path === "/billing/iap/entitlement") {
      return reply(server.paid ?? (server.tier === "not-team" ? { effectiveTier: null, provider: null } : { effectiveTier: "TEAM", provider: "apple" }));
    }
    if (!path.startsWith("/billing/seats") || server.off) return reply({ error: "Not found" }, 404);
    if (path === "/billing/seats/refresh") {
      if (!server.late && !server.uncounted && server.tier !== "not-team" && server.buyer) count();
      return reply({ unread: server.uncounted ? 1 : 0, ...seatsAnswer() });
    }
    return reply(seatsAnswer());
  }));
});
afterEach(() => { screen?.unmount(); vi.unstubAllGlobals(); });

async function open() {
  screen = mountScreen(() => createElement(SeatsCard, { otherOperation: other, onBusy: (b: boolean) => { busy.push(b); }, isCurrentVisit: () => visit }));
  await screen.settle();
  return screen;
}
/** An Apple Team subscription of this account that the server knows. */
function owned(seats: number, productId = MONTHLY) {
  store.chains = [{ transactionId: "800", productId, active: true }];
  store.seats = seats;
  count();
}

describe("What the card offers", () => {
  it("a team without a plan: the members as the first number, the store's total, up and down", async () => {
    const s = await open();
    expect(s.texts()).toEqual(expect.arrayContaining(["Seats: 3", "Total per month: ¤21", "Price per seat: ¤7"]));
    s.press("One seat more");
    expect(s.texts()).toContain("Total per month: ¤28");
    expect(ui.said).toEqual(["Seats: 4. Total per month: ¤28"]);
    s.press("One seat fewer"); s.press("One seat fewer");
    expect(s.texts()).toContain(t("teamSeats.tooFew", { members: 3 }));
    expect(() => s.press("One seat fewer")).toThrow(/disabled/);
    s.press("Yearly");
    expect(s.texts()).toContain("Total per year: ¤140");
  });

  it("prices in steps are shown as the store gives them", async () => {
    ui.native.offers = async () => [{ ...offer(MONTHLY, "monthly", 7), tiers: [{ from: 1, price: "¤7" }, { from: 11, price: "¤5" }] }];
    expect((await open()).texts()).toEqual(expect.arrayContaining(["From seat 1 on, per seat: ¤7", "From seat 11 on, per seat: ¤5"]));
  });

  it("shows nothing when the server's switch is off or the person may not manage seats, and then asks no store", async () => {
    ui.native.chains = vi.fn(); ui.native.offers = vi.fn();
    server.off = true;
    expect((await open()).all()).toEqual([]);
    screen!.unmount();
    server.off = false; server.manages = false;
    expect((await open()).all()).toEqual([]);
    expect(ui.native.chains).not.toHaveBeenCalled();
    expect(ui.native.offers).not.toHaveBeenCalled();
  });

  it("an app or an iOS without the seat calls, and a store without the product, sell nothing and name no price", async () => {
    const native = ui.native;
    ui.native = { ...native, supported: false };
    expect((await open()).texts()).toEqual([t("teamSeats.title"), t("teamSeats.needsUpdate")]);
    screen!.unmount();
    ui.native = null;
    expect((await open()).texts()).toEqual([t("teamSeats.title"), t("teamSeats.needsUpdate")]);
    screen!.unmount();
    ui.native = { ...native, offers: async () => [] };
    expect((await open()).texts()).toEqual([t("teamSeats.title"), t("teamSeats.notForSale")]);
  });

  it("no connection: says so, and a second try loads", async () => {
    server.offline = () => true;
    const s = await open();
    expect(s.texts()).toContain(t("teamSeats.loadFailed"));
    server.offline = () => false;
    s.press(t("common.retry"));
    await s.settle();
    expect(s.button("Buy seats")).toBeDefined();
  });

  it("a store history that cannot be read offers nothing", async () => {
    store.unreadable = true;
    expect((await open()).texts()).toContain(t("teamSeats.loadFailed"));
  });

  it.each([
    ["elsewhere", "bought on the web", () => { owned(4); server.stripe = 4; server.buyer = null; }],
    ["elsewhere", "another Apple account", () => { owned(4); store.chains = []; }],
    ["elsewhere", "Individual paid on the web", () => { server.paid = { effectiveTier: "INDIVIDUAL", provider: "stripe" }; }],
    ["elsewhere", "Individual paid by another Apple account", () => { server.paid = { effectiveTier: "INDIVIDUAL", provider: "apple" }; }],
    ["elsewhere", "an old plan that support has to place", () => { server.paid = { effectiveTier: null, provider: null, hasManualReview: true }; }],
    ["elsewhere", "a payment a store still collects", () => { server.paid = { effectiveTier: null, provider: null, paymentRetry: "apple" }; }],
    ["elsewhere", "a pause at the other store", () => { server.paid = { effectiveTier: null, provider: null, storePlanPaused: "google" }; }],
    ["elsewhere", "an old Team plan", () => { owned(4); server.tier = "team-legacy"; server.buyer = null; }],
    ["buyer", "a colleague bought it", () => { owned(4); server.buyer = "B"; }],
    ["unlinked", "not linked yet", () => { store.chains = [{ transactionId: "800", productId: YEARLY, active: true }]; }],
    ["grace", "the payment failed", () => { owned(4); server.tier = "team-grace"; }],
    ["unclear", "an old product", () => owned(4, "com.braavolabs.pro.monthly")],
    ["unclear", "two subscriptions", () => { owned(4); store.chains.push({ transactionId: "801", productId: YEARLY, active: true }); }],
  ] as const)("blocked, %s: %s", async (reason, _why, given) => {
    given();
    const s = await open();
    expect(s.texts()).toContain(t(`teamSeats.blocked.${reason}`));
    expect(s.button("Buy seats") ?? s.button("Change number of seats")).toBeUndefined();
  });

  it("another person on the same phone, whose Apple account holds the first one's plan, is not sold a second one", async () => {
    owned(4); server.tier = "not-team"; server.capacity = 0; server.buyer = null; server.members = ["B"];
    useAppStore.getState().setAuth(randomUUID(), "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    expect((await open()).texts()).toContain(t("teamSeats.blocked.unlinked"));
  });
});

it("an Individual plan of this same Apple account can move up to Team", async () => {
  server.paid = { effectiveTier: "INDIVIDUAL", provider: "apple" };
  store.chains = [{ transactionId: "600", productId: "com.braavolabs.individual.monthly", active: true }];
  expect((await open()).button("Buy seats")).toBeDefined();
});

describe("A number the server does not know for sure", () => {
  it("unknown: no change is offered until it is counted", async () => {
    owned(4); server.capacity = null; server.uncounted = true;
    const s = await open();
    expect(s.texts()).toContain(t("teamSeats.unknown"));
    expect(s.button("Change number of seats")).toBeUndefined();
    server.uncounted = false;
    s.press("Count again");
    await s.settle();
    expect(s.texts()).toContain("Seats: 5");
  });

  it("an old number: the lock stays while the store cannot be asked, and nothing is bought on it", async () => {
    owned(3);
    const s = await open();
    server.late = server.uncounted = true;
    s.press("Change number of seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("not-checked"));
    expect(store.bought).toEqual([]);

    // Bought, and only then the store stops answering our server.
    server.uncounted = false;
    s.press("Change number of seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("counting"));
    server.uncounted = true;
    s.press("Count again");
    await s.settle();
    expect(s.texts()).toContain(outcome("counting"));
    expect(() => s.press("Change number of seats")).toThrow(/disabled/);
    expect(store.bought).toHaveLength(1);
  });
});

describe("Buying", () => {
  it("counts only what the server confirms, then finishes the sale", async () => {
    const s = await open();
    s.press("One seat more"); s.press("Buy seats");
    await s.settle();
    expect(store.bought).toEqual([{ productId: MONTHLY, seats: 4 }]);
    expect(store.finished).toEqual(["900"]);
    expect(s.texts()).toEqual(expect.arrayContaining(["Bought: 4 · In use: 1", outcome("done")]));
    expect(ui.said.slice(1)).toEqual([outcome("done")]);
    expect(busy).toEqual([true, false]);
  });

  it("changing: only more than now, on the plan already bought", async () => {
    owned(4, YEARLY);
    const s = await open();
    expect(s.button("Monthly")).toBeUndefined();
    expect(s.texts()).toEqual(expect.arrayContaining(["Seats: 5", t("teamSeats.changeNote"), t("teamSeats.fewerNote")]));
    expect(() => s.press("One seat fewer")).toThrow(/disabled/);
    s.press("Change number of seats");
    await s.settle();
    expect(store.bought).toEqual([{ productId: YEARLY, seats: 5 }]);
    expect(s.texts()).toContain("Bought: 5 · In use: 1");
  });

  it("cancelled: nothing is said and nothing is locked", async () => {
    store.answer = "cancelled";
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(ui.said).toEqual([]);
    expect(requests).not.toContain("POST /billing/iap/verify");
    s.press("Buy seats");
    await s.settle();
    expect(store.bought).toHaveLength(2);
  });

  it.each([["pending", "pending"], ["unknown", "unknown"], ["throws", "unknown"]] as const)("%s: no seats, no second purchase until counted again", async (answer, said) => {
    store.answer = answer;
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome(said));
    expect(store.finished).toEqual([]);
    expect(() => s.press("Buy seats")).toThrow(/disabled/);
    s.press("Count again");
    await s.settle();
    expect(s.texts()).not.toContain(outcome(said));
    s.press("Buy seats");
    await s.settle();
  });

  it("leaving the screen does not open the buy button again; another account is not held by it", async () => {
    store.answer = "pending";
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    s.unmount();
    const back = await open();
    expect(back.texts()).toContain(outcome("pending"));
    expect(() => back.press("Buy seats")).toThrow(/disabled/);
    back.unmount();
    useAppStore.getState().setAuth(randomUUID(), "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    expect((await open()).texts()).not.toContain(outcome("pending"));
  });

  it("the screen is left while the store asks: the warning waits for the return", async () => {
    let answer!: (sale: unknown) => void;
    ui.native.purchase = () => new Promise(done => { answer = done; });
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    s.unmount();
    const back = await open();
    answer({ outcome: "unknown" });
    await back.settle();
    ui.native.purchase = vi.fn();
    back.press("Buy seats");
    await back.settle();
    expect(ui.native.purchase).not.toHaveBeenCalled();
    expect(back.texts()).toContain(outcome("unknown"));
  });

  it("a first purchase approved later is not linked by itself: the card asks for a restore, and after it the warning goes", async () => {
    store.answer = "pending";
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    store.chains = [{ transactionId: "901", productId: MONTHLY, active: true }];
    ui.resume.forEach(f => f("active"));
    await s.settle();
    expect(s.texts()).toEqual(expect.arrayContaining([t("teamSeats.blocked.unlinked"), outcome("pending")]));
    other = true;
    s.all();
    other = false;
    await s.settle();
    // A restore that linked nothing, or a cancelled plan purchase, says nothing about the open one.
    expect(s.texts()).toContain(outcome("pending"));
    other = true;
    s.all();
    store.seats = 3; count();
    other = false;
    await s.settle();
    expect(s.texts()).toContain("Bought: 3 · In use: 1");
    expect(s.texts()).not.toContain(outcome("pending"));
  });

  it("added seats that wait for approval stay held after another plan action", async () => {
    owned(3);
    store.answer = "pending";
    const s = await open();
    s.press("Change number of seats");
    await s.settle();
    other = true; s.all(); other = false;
    await s.settle();
    expect(s.texts()).toContain(outcome("pending"));
    expect(() => s.press("Change number of seats")).toThrow(/disabled/);
  });

  it("seats added to a linked plan and approved later show when the person comes back", async () => {
    store.answer = "pending";
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    owned(3);
    ui.resume.forEach(f => f("active"));
    await s.settle();
    expect(s.texts()).toContain("Bought: 3 · In use: 1");
  });

  it("refused by the store: nothing was bought, buying stays open", async () => {
    store.answer = "refused";
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("refused"));
    s.press("Buy seats");
    await s.settle();
  });

  it("the connection goes after the charge: not confirmed, the sale stays unfinished, and later it is only linked", async () => {
    const s = await open();
    server.offline = path => path === "/billing/iap/verify";
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("unconfirmed"));
    expect(store.finished).toEqual([]);
    expect(s.button("Buy seats")).toBeUndefined();
    s.press("Count again");
    await s.settle();
    expect(s.texts()).toContain(t("teamSeats.blocked.unlinked"));
    expect(store.bought).toHaveLength(1);
  });

  it("the server refuses the paid purchase: says so also when it offers no seats any more", async () => {
    const s = await open();
    const buy = ui.native.purchase;
    ui.native.purchase = async (productId: string, seats: number) => { server.foreign = true; server.off = true; return buy(productId, seats); };
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("unlinked"));
    expect(store.finished).toEqual([]);
  });

  it("confirmed but not counted yet: waits for the server's number", async () => {
    server.late = true;
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("counting"));
    expect(s.texts()).not.toContain(outcome("done"));
    server.late = false;
    s.press("Count again");
    await s.settle();
    expect(s.texts()).toContain("Bought: 3 · In use: 1");
    expect(s.texts()).not.toContain(outcome("counting"));
  });

  it("a verified answer that is not a live Team plan is not a success", async () => {
    server.inactive = true;
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("unconfirmed"));
    expect(store.finished).toEqual([]);
  });

  it("refunded or ended: the plan is gone and a new purchase is possible", async () => {
    owned(4);
    store.chains[0]!.active = false; server.tier = "not-team"; server.capacity = 0; server.buyer = null;
    const s = await open();
    expect(s.texts().join()).not.toContain("Bought");
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain("Bought: 3 · In use: 1");
  });

  it("an ended chain of another Braavolabs account stops before the store is asked", async () => {
    store.chains = [{ transactionId: "700", productId: MONTHLY, active: false }];
    server.foreign = true;
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("other-account"));
    expect(store.bought).toEqual([]);
  });

  // The native module tells no dates, so the seats cannot know whose chain it is: then nothing is sold.
  it.each([["is open: not taken over", {}, false], ["reached its owner: the server is asked", { done: true }, true]])(
    "a purchase begun here by another person %s", async (_, theirs, goes) => {
    const note = (daysOn: number, more: object = {}) => ({ productId: MONTHLY, at: Date.now() - (9 - daysOn) * 86_400_000, ...more });
    owned(4);
    ui.notes = JSON.stringify({ "tenant-A:A": note(2, { done: true }), "tenant-B:B": note(1, theirs) });
    const s = await open();
    const before = requests.length;
    s.press("Change number of seats");
    await s.settle();
    expect(s.texts().includes(outcome("other-account"))).toBe(!goes);
    expect(requests.slice(before).some(path => path.includes("/iap/verify"))).toBe(goes);
  });

  it("a seat in another team's plan is named as that, not as another account", async () => {
    store.chains = [{ transactionId: "700", productId: MONTHLY, active: false }];
    server.check = { status: 409, body: { error: "This seat belongs to another team", code: "APPLE_SEAT_NOT_A_PURCHASE" } };
    const s = await open();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("given-seat"));
    expect(store.bought).toEqual([]);
  });

  it.each([
    ["the server cannot be asked", () => { server.offline = () => true; }],
    ["the store history cannot be read", () => { store.unreadable = true; }],
  ])("%s right before buying: nothing is bought", async (_, breaks) => {
    const s = await open();
    breaks();
    s.press("Buy seats");
    await s.settle();
    expect(s.texts()).toContain(outcome("not-checked"));
    expect(store.bought).toEqual([]);
  });

  it("an old purchase the server never accepts leads to support, a passing fault does not", async () => {
    store.chains = [{ transactionId: "700", productId: MONTHLY, active: false }];
    const s = await open();
    const buy = async (check: typeof server.check, offline = false) => {
      server.check = check; server.offline = path => offline && path === "/billing/iap/verify";
      s.press("Buy seats");
      await s.settle();
      return (["not-checked", "check-failed"] as const).filter(o => s.texts().includes(outcome(o))).join();
    };
    // Refused for this purchase, or a plan only support can place: at once.
    for (const status of [400, 404, 422]) expect(await buy({ status })).toBe("check-failed");
    const review = { outcome: "manual_review", providerStatus: "active", receiptTier: null, effectiveTier: null, expiresAt: null };
    expect(await buy({ status: 200, body: review })).toBe("check-failed");
    // No connection, or too many requests, however often.
    store.chains = [{ transactionId: "701", productId: MONTHLY, active: false }];
    for (let i = 0; i < 3; i++) { expect(await buy(null, true)).toBe("not-checked"); expect(await buy({ status: 429 })).toBe("not-checked"); }
    // An answer nobody can read, and a fault of the server: once is a bad moment, twice on the same purchase is not.
    expect(await buy({ status: 200, body: { outcome: "?" } })).toBe("not-checked");
    expect(await buy({ status: 502 })).toBe("check-failed");
    expect(store.bought).toEqual([]);
    // Once the check works, the purchase goes on.
    expect(await buy(null)).toBe("");
    expect(store.bought).toHaveLength(1);
  });

  it("two purchases that give Team: their sum is no number of either, so nothing is offered", async () => {
    owned(1); server.capacity = 2; server.buyer = null; server.purchases = 2;
    const s = await open();
    expect(s.texts()).toContain(t("teamSeats.blocked.unclear"));
    expect(s.button("Change number of seats")).toBeUndefined();
  });

  it("a paid plan the server cannot name is not doubled, also when it is found right before buying", async () => {
    const s = await open();
    server.unrecorded = true;
    s.press("Buy seats");
    await s.settle();
    expect(store.bought).toEqual([]);
    expect(s.texts()).toEqual(expect.arrayContaining([outcome("changed"), t("teamSeats.blocked.paid")]));
    expect(s.button("Buy seats")).toBeUndefined();
  });

  it("seats bought elsewhere in the meantime: nothing is bought on an old number", async () => {
    owned(4);
    const s = await open();
    server.capacity = store.seats = 9;
    s.press("Change number of seats");
    await s.settle();
    expect(store.bought).toEqual([]);
    expect(s.texts()).toEqual(expect.arrayContaining([outcome("changed"), "Bought: 9 · In use: 1", "Seats: 10"]));
  });

  it("a restore linked a subscription since: a first purchase does not become a second one", async () => {
    const s = await open();
    owned(4);
    s.press("Buy seats");
    await s.settle();
    expect(store.bought).toEqual([]);
    expect(s.button("Buy seats")).toBeUndefined();
  });

  it.each([
    ["another account signs in", () => useAppStore.getState().setAuth(randomUUID(), "tenant-B", { id: "B", email: "b@example.invalid", name: "B" })],
    ["the person leaves the screen", () => { visit = false; }],
  ])("%s before the store is asked: nothing is bought", async (_, leave) => {
    const s = await open();
    s.press("Buy seats");
    leave();
    await s.settle();
    expect(store.bought).toEqual([]);
    expect(ui.said).toEqual([]);
  });

  it("two taps are one purchase, and a running restore or plan purchase locks the card", async () => {
    const s = await open();
    const tap = s.button("Buy seats")!.props.onPress;
    tap(); tap();
    await s.settle();
    expect(store.bought).toHaveLength(1);
    s.unmount();
    other = true;
    owned(3);
    const locked = await open();
    expect(() => locked.press("Change number of seats")).toThrow(/disabled/);
    expect(() => locked.press("Count again")).toThrow(/disabled/);
  });
});

it("every language has words for every line", () => {
  const lines = ["title", "buy", "change", "tooFew", "fewerNote", "changeNote", "countAgain", "needsUpdate", "notForSale", "loadFailed", "unknown",
    ...["elsewhere", "paid", "buyer", "unlinked", "grace", "unclear"].map(k => `blocked.${k}`),
    ...["done", "counting", "unconfirmed", "unlinked", "pending", "unknown", "refused", "changed", "not-checked", "check-failed", "other-account", "given-seat"].map(k => `outcome.${k}`)];
  const all = SUPPORTED_LOCALES.map(locale => { setLocale(locale, { persist: false }); return lines.map(k => t(`teamSeats.${k}` as any)); });
  setLocale("en", { persist: false });
  expect(all).toHaveLength(14);
  // Two related languages may share a short button; none may fall back to English or to the bare key.
  const english = all[SUPPORTED_LOCALES.indexOf("en")]!;
  all.filter(words => words !== english).forEach(words => lines.forEach((line, i) => {
    expect(words[i]).not.toBe(english[i]);
    expect(words[i]).not.toContain("teamSeats.");
  }));
});
