import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MAL-04: the real raise section through read, amount, review, approval and write, with the real api client, store and
// translations. The server is synthetic but keeps the platform's compare-and-set rule (409 BUDGET_CHANGED, nothing
// written, when the expected limit is no longer the stored one). Not a device test.
const ui = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  Alert: { alert: ui.alert }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import { LimitRaiseSection } from "../components/LimitRaiseSection";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { getPalette } from "./palette";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let limit: number | null, spent: number;
let reads: "ok" | "down";
/** Runs when the write arrives, before the server compares: somebody else is faster. */
let race: () => void;
/** The write lands and its answer is lost. */
let loseAnswer: boolean;
let writes: any[];
let screen: ReturnType<typeof mountScreen>;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  limit = 10; spent = 10; reads = "ok"; race = () => {}; loseAnswer = false; writes = [];
  ui.alert.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    if ((init.method ?? "GET") === "GET" && path === "/companies/co-1/summary") {
      if (reads === "down") return reply({ error: "down" }, 500);
      return reply({ companyId: "co-1", budget: { state: limit === null ? "none" : spent >= limit ? "over" : "ok", limitUsd: limit, spentUsd: spent } });
    }
    if (init.method === "PATCH" && path === "/companies/co-1/budget") {
      const body = JSON.parse(init.body);
      writes.push(body);
      race();
      if ("expectedMonthlyBudgetUsd" in body && body.expectedMonthlyBudgetUsd !== limit) {
        return reply({ error: "Budget changed since it was read", code: "BUDGET_CHANGED", details: { monthlyBudgetUsd: limit, limitReadable: true } }, 409);
      }
      limit = body.monthlyBudgetUsd;
      if (loseAnswer) throw new TypeError("Network request failed");
      return reply({ success: true, monthlyBudgetUsd: limit });
    }
    return reply({ error: "unexpected" }, 500);
  }));
  screen = mountScreen(() => createElement(LimitRaiseSection, { token: "token-A", companyId: "co-1" }));
  await screen.settle();
});
afterEach(() => { screen.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

const field = () => screen.all().find(n => n.type === "TextInput");
function review(amount: string) {
  if (!field()) screen.press(t("limitRaise.action"));
  field()!.props.onChangeText(amount);
  screen.press(t("limitRaise.review"));
}
async function approve(to: string) {
  screen.press(t("limitRaise.approve", { to }));
  await screen.settle();
}
const says = (key: string, vars?: Record<string, string>) => screen.texts().includes(t(key, vars));

describe("raising the company limit", () => {
  it("sends the new limit together with the limit the person saw, once, only after the separate approval", async () => {
    review("25");
    expect(says("limitRaise.summary", { from: "$10.00", to: "$25.00", spent: "$10.00" })).toBe(true);
    expect(writes).toEqual([]);
    await approve("$25.00");
    expect(writes).toEqual([{ monthlyBudgetUsd: 25, expectedMonthlyBudgetUsd: 10 }]);
    expect(limit).toBe(25);
    expect(says("limitRaise.done", { to: "$25.00" })).toBe(true);
  });

  it("two presses on approve write once", async () => {
    review("25");
    const twice = screen.button(t("limitRaise.approve", { to: "$25.00" }))!.props.onPress;
    twice(); twice();
    await screen.settle();
    expect(writes).toHaveLength(1);
    expect(says("limitRaise.done", { to: "$25.00" })).toBe(true);
  });

  it("somebody changes the limit between the fresh read and the write: nothing is written, the new limit is shown and the amount asked again", async () => {
    race = () => { limit = 40; };
    review("25");
    await approve("$25.00");
    expect(limit).toBe(40);
    expect(writes).toHaveLength(1);
    expect(says("limitRaise.changedTo", { limit: "$40.00" })).toBe(true);
    expect(says("limitRaise.current", { limit: "$40.00", spent: "$10.00" })).toBe(true);
    expect(says("limitRaise.done", { to: "$25.00" })).toBe(false);
    expect(ui.alert).not.toHaveBeenCalled();
    // The old amount is gone and cannot be approved again.
    expect(field()!.props.value).toBe("");
    expect(screen.button(t("limitRaise.approve", { to: "$25.00" }))).toBeUndefined();
    review("25");
    expect(says("limitRaise.err.not-higher")).toBe(true);
    expect(writes).toHaveLength(1);

    race = () => {};
    review("60");
    expect(says("limitRaise.summary", { from: "$40.00", to: "$60.00", spent: "$10.00" })).toBe(true);
    await approve("$60.00");
    expect(writes.at(-1)).toEqual({ monthlyBudgetUsd: 60, expectedMonthlyBudgetUsd: 40 });
    expect(limit).toBe(60);
    expect(says("limitRaise.done", { to: "$60.00" })).toBe(true);
  });

  it("a change that the fresh read already sees is asked again in the same way, without a write", async () => {
    review("25");
    limit = 15;
    await approve("$25.00");
    expect(writes).toEqual([]);
    expect(says("limitRaise.changedTo", { limit: "$15.00" })).toBe(true);
    expect(field()!.props.value).toBe("");
  });

  it("the conflict is told without a number when the new limit cannot be read", async () => {
    race = () => { limit = 40; reads = "down"; };
    review("25");
    await approve("$25.00");
    expect(limit).toBe(40);
    expect(says("limitRaise.err.limitChanged")).toBe(true);
    expect(field()!.props.value).toBe("");
  });

  it("the limit was taken away meanwhile: said in an alert, since the section has nothing left to raise", async () => {
    race = () => { limit = null; };
    review("25");
    await approve("$25.00");
    expect(limit).toBeNull();
    expect(ui.alert).toHaveBeenCalledWith(t("limitRaise.title"), t("limitRaise.err.no-limit"));
    expect(screen.texts()).toEqual([]);
  });

  it("a lost answer of a write that landed is still decided from a fresh read", async () => {
    loseAnswer = true;
    review("25");
    await approve("$25.00");
    expect(limit).toBe(25);
    expect(says("limitRaise.done", { to: "$25.00" })).toBe(true);
  });

  it("the amount field has a visible edge and a name in both themes", () => {
    screen.press(t("limitRaise.action"));
    const props = field()!.props;
    expect(props.accessibilityLabel).toBe(t("limitRaise.amountLabel"));
    expect(props.style.borderWidth).toBe(1);
    expect(props.style.borderColor).toBe(getPalette("light").outline);
    for (const theme of ["light", "dark"] as const) expect(getPalette(theme).outline).not.toBe("transparent");
  });

  it("names the new limit in every language", () => {
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const line = t("limitRaise.changedTo", { limit: "$40.00" });
      expect(line).toContain("$40.00");
      seen.add(line);
    }
    expect(seen.size).toBe(SUPPORTED_LOCALES.length);
  });
});
