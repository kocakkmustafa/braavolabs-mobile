import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MAL-08: the real company screen with its real model, limit and raise sections, api client, store and translations. The
// server is synthetic but keeps the platform rules of model-authority.ts (switch ON): role, offered models, company
// limit 402 SPEND_STOPPED, compare-and-set of the limit. Not a device test.
const ui = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "ActivityIndicator", "KeyboardAvoidingView"].map(n => [n, n])),
  Keyboard: { isVisible: () => false },
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  Alert: { alert: ui.alert }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({ id: "co-1" }), useRouter: () => ({ push: () => {}, back: () => {} }) }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "s", Error: "e" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
// Neighbours with no part in this path.
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/TeamRoom", () => ({ TEAM_ROOMS: false, TeamRoom: () => null }));
vi.mock("../components/MemoryApiPanel", () => ({ MemoryApiPanel: () => null }));
vi.mock("../components/SavedMemory", () => ({ SavedMemory: () => null }));
vi.mock("../components/MemoryConsent", async () => ({ MemoryConsent: () => null, MemoryReviewContext: (await import("react")).createContext(null) }));
vi.mock("../components/BrandMascot", () => ({ BrandMascot: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../components/CompanyActivityRow", () => ({ CompanyActivityRow: () => null }));
vi.mock("../components/PipelineRow", () => ({ PipelineRow: () => null }));

import CompanyDetail from "../app/companies/[id]";
import { setOfflineModeAccessor } from "./api";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const EFFORTS: Record<string, string[]> = { "model-a": [], "model-b": ["low", "high"] };
type Agent = { id: string; name: string; model: string; reasoningEffort: string | null };
let server: {
  on: boolean; canChange: boolean; status: string; limit: number | null; spent: number | null; agents: Agent[];
  /** Runs when a model write arrives, before the server judges it. */
  race: () => void; loseAnswer: boolean; down: boolean; moneyDown: boolean;
  /** The options answer budget-unreadable: the month's spend is not known, or the stored limit cannot be read. */
  unreadable: boolean;
};
let writes: { path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;
const over = () => server.limit !== null && (server.spent ?? 0) >= server.limit;
const budget = () => ({ state: over() ? "over" : "ok", limitUsd: server.limit, spentUsd: server.spent });

async function open() { screen = mountScreen(() => createElement(CompanyDetail)); await screen.settle(); await screen.settle(); }
beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  ui.alert.mockReset();
  writes = [];
  server = {
    on: true, canChange: true, status: "ACTIVE", limit: 10, spent: 2, race: () => {}, loseAnswer: false, down: false, moneyDown: false, unreadable: false,
    agents: [{ id: "ag-1", name: "Researcher", model: "model-a", reasoningEffort: null }, { id: "ag-2", name: "Writer", model: "model-b", reasoningEffort: "high" }],
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (method !== "GET") writes.push({ path, body });
    if (method === "GET") {
      if (path === "/companies/co-1") return reply({ id: "co-1", slug: "co", name: "Acme", description: null, status: server.status, primitives: [], agents: server.agents, pipelines: [] });
      if (path.startsWith("/companies/co-1/activity-feed")) return reply({ items: [], nextCursor: null });
      if (path === "/companies/co-1/summary") return server.moneyDown ? reply({ error: "down" }, 500) : reply({ companyId: "co-1", budget: budget() });
      if (path === "/companies/co-1/models") return reply({ models: [], generatedAt: "2026-12-22T00:00:00Z" });
      if (path === "/companies/co-1/models/options") {
        if (server.down) return reply({ error: "down" }, 500);
        if (!server.on) return reply({ error: "Not found" }, 404);
        return reply({
          contract: "model-options-v1", companyId: "co-1", canChange: server.canChange, provider: "SYNTHETIC", source: "byok", budget: budget(),
          options: Object.entries(EFFORTS).map(([model, reasoningEfforts]) => ({ model, refusal: over() ? "budget" : server.unreadable ? "budget-unreadable" : null, reasoningEfforts })),
          agents: server.agents.map(a => ({ ...a, runsOn: a.model })), generatedAt: "2026-12-22T00:00:00Z",
        });
      }
    }
    if (method === "PATCH" && path.startsWith("/companies/co-1/agents/")) {
      server.race();
      const agent = server.agents.find(a => path.endsWith(`/${a.id}`))!;
      const { expected, ...fields } = body;
      if ((expected?.model !== undefined && expected.model !== agent.model) || (expected?.reasoningEffort !== undefined && expected.reasoningEffort !== agent.reasoningEffort)) {
        return reply({ error: "changed", code: "AGENT_CHANGED" }, 409);
      }
      if (!server.canChange) return reply({ error: "Forbidden", code: "MODEL_CHANGE_FORBIDDEN" }, 403);
      if (over() && !(body.model === agent.model && body.reasoningEffort === null)) {
        return reply({ error: "Spend limit reached", code: "SPEND_STOPPED", details: { scope: "company", raiseCompanyId: "co-1" } }, 402);
      }
      if (body.reasoningEffort && !EFFORTS[body.model]?.includes(body.reasoningEffort)) return reply({ error: "no", code: "MODEL_NOT_AVAILABLE", details: { reason: "effort" } }, 422);
      Object.assign(agent, fields);
      if (server.loseAnswer) throw new TypeError("Network request failed");
      return reply(agent);
    }
    if (method === "PATCH" && path === "/companies/co-1/budget") {
      if (body.expectedMonthlyBudgetUsd !== server.limit) return reply({ error: "changed", code: "BUDGET_CHANGED" }, 409);
      server.limit = body.monthlyBudgetUsd;
      return reply({ success: true, monthlyBudgetUsd: server.limit });
    }
    if (method === "POST" && path === "/companies/co-1/pause") { server.status = "PAUSED"; return reply({ success: true, status: "PAUSED" }); }
    return reply({ error: "unexpected" }, 500);
  }));
});
afterEach(() => { screen.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

const says = (key: string, vars?: Record<string, string>) => screen.texts().includes(t(key, vars));
const change = (agent: string) => screen.press(`${t("agentModel.change")}: ${agent}`);
async function approve() { screen.press(t("agentModel.approve")); await screen.settle(); await screen.settle(); }
const agentWrites = () => writes.filter(w => w.path.includes("/agents/"));

async function refresh() {
  const pulled = screen.all().map(n => n.props.refreshControl).find(Boolean) as any;
  await pulled.props.onRefresh();
  await screen.settle(); await screen.settle();
}
const amount = (text: string) => screen.all().find(n => n.type === "TextInput")!.props.onChangeText(text);
async function raiseTo(usd: number) {
  amount(String(usd));
  screen.press(t("limitRaise.review"));
  screen.press(t("limitRaise.approve", { to: `$${usd.toFixed(2)}` }));
  await screen.settle(); await screen.settle();
}

describe("the raise a refused choice asks for", () => {
  it("a limit of 0 in a month without spend can be raised", async () => {
    server.limit = 0; server.spent = null;
    await open();
    screen.press(t("launch.raiseAction"));
    await screen.settle();
    await raiseTo(5);
    expect(writes).toEqual([{ path: "/companies/co-1/budget", body: { monthlyBudgetUsd: 5, expectedMonthlyBudgetUsd: 0 } }]);
    expect(says("agentModel.limitNotice")).toBe(false);
  });

  it("a budget that cannot be read says so, and the raise opens once it can", async () => {
    server.spent = 10; server.moneyDown = true;
    await open();
    expect(says("limitRaise.err.unreadable")).toBe(false);
    screen.press(t("launch.raiseAction"));
    await screen.settle();
    expect(says("limitRaise.err.unreadable")).toBe(true);
    server.moneyDown = false;
    screen.press(t("common.retry"));
    await screen.settle();
    await raiseTo(20);
    expect(server.limit).toBe(20);
  });

  it("a limit somebody else raised is in force here after a refresh", async () => {
    server.spent = 10;
    await open();
    server.limit = 50;
    await refresh();
    expect(says("agentModel.limitNotice")).toBe(false);
    expect(says("limitRaise.current", { limit: "$50.00", spent: "$10.00" })).toBe(true);
  });

  it("a limit somebody else raised during the approval is shown, and the choices are read again", async () => {
    server.spent = 10;
    await open();
    screen.press(t("launch.raiseAction"));
    await screen.settle();
    amount("30");
    screen.press(t("limitRaise.review"));
    server.limit = 40;
    screen.press(t("limitRaise.approve", { to: "$30.00" }));
    await screen.settle(); await screen.settle();
    expect(writes).toEqual([]);
    expect(says("limitRaise.changedTo", { limit: "$40.00" })).toBe(true);
    expect(says("agentModel.limitNotice")).toBe(false);
  });
});

describe("choosing the model and the effort of an agent on the company screen", () => {
  it("model and level are reviewed, approved separately and written once; the screen shows what the server now has", async () => {
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("chat.modelEffort.high"));
    screen.press(t("agentModel.review"));
    expect(says("agentModel.summary", { agent: "Researcher", from: "model-a · Provider default", to: "model-b · High" })).toBe(true);
    expect(writes).toEqual([]);
    await approve();
    expect(writes).toEqual([{ path: "/companies/co-1/agents/ag-1", body: { model: "model-b", reasoningEffort: "high", expected: { model: "model-a", reasoningEffort: null } } }]);
    expect(says("agentModel.done", { agent: "Researcher", to: "model-b · High" })).toBe(true);
    expect(screen.texts().filter(x => x === "model-b · High")).toHaveLength(2);
  });

  it("another model without that level puts the agent back to the model's default", async () => {
    await open();
    change("Writer");
    screen.press("model-a");
    expect(screen.button(t("chat.modelEffort.high"))).toBeUndefined();
    screen.press(t("agentModel.review"));
    await approve();
    expect(agentWrites()[0]!.body).toEqual({ model: "model-a", reasoningEffort: null, expected: { model: "model-b", reasoningEffort: "high" } });
  });

  it("somebody changed the agent meanwhile: nothing is written", async () => {
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    server.agents[0]!.model = "model-b";
    await approve();
    expect(writes).toEqual([]);
    expect(says("agentModel.changed")).toBe(true);
  });

  it("somebody changed the agent between the last read and the write: the server refuses and their choice stays", async () => {
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    server.race = () => { server.agents[0]!.reasoningEffort = "low"; };
    await approve();
    expect(server.agents[0]).toMatchObject({ model: "model-a", reasoningEffort: "low" });
    expect(says("agentModel.changed")).toBe(true);
  });

  it("an agent that is gone while its choice is open does not block the others", async () => {
    await open();
    change("Researcher");
    server.agents.shift();
    await refresh();
    expect(screen.button(`${t("agentModel.change")}: Writer`)).toBeDefined();
  });

  it("the limit is reached at the write: the refusal opens the raise on this screen, and after it the choice goes through", async () => {
    await open();
    expect(says("agentModel.limitNotice")).toBe(false);
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    server.race = () => { server.spent = 12; };
    await approve();
    expect(server.agents[0]!.model).toBe("model-a");
    expect(says("agentModel.refusal.budget")).toBe(true);
    expect(says("agentModel.limitNotice")).toBe(true);

    screen.press(t("launch.raiseAction"));
    screen.all().find(n => n.type === "TextInput")!.props.onChangeText("30");
    screen.press(t("limitRaise.review"));
    screen.press(t("limitRaise.approve", { to: "$30.00" }));
    await screen.settle(); await screen.settle();
    expect(writes.at(-1)).toEqual({ path: "/companies/co-1/budget", body: { monthlyBudgetUsd: 30, expectedMonthlyBudgetUsd: 10 } });
    expect(says("agentModel.limitNotice")).toBe(false);
    expect(says("agentModel.refusal.budget")).toBe(false);

    server.race = () => {};
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    await approve();
    expect(server.agents[0]!.model).toBe("model-b");
  });

  it("a reached limit shows paid choices as unavailable, still lets a level go back to the default, and ends by a confirmed pause", async () => {
    server.spent = 10;
    await open();
    expect(says("agentModel.limitNotice")).toBe(true);
    change("Writer");
    expect(() => screen.press(`model-a. ${t("agentModel.refusal.budget")}`)).toThrow(/disabled/);
    screen.press(t("chat.modelEffort.low"));
    screen.press(t("agentModel.review"));
    expect(says("agentModel.refusal.budget")).toBe(true);
    screen.press(t("chat.modelEffortDefault"));
    screen.press(t("agentModel.review"));
    await approve();
    expect(server.agents[1]!.reasoningEffort).toBeNull();

    screen.press(t("agentModel.pause"));
    expect(server.status).toBe("ACTIVE");
    const [title, , buttons] = ui.alert.mock.calls.at(-1)!;
    expect(title).toBe(t("agentModel.pauseTitle"));
    expect(buttons.map((b: any) => b.style)).toEqual(["cancel", "destructive"]);
    buttons[1].onPress();
    await screen.settle();
    expect(server.status).toBe("PAUSED");
    expect(screen.button(t("agentModel.pause"))).toBeUndefined();
  });

  it("a stored model the server does not offer keeps its level on the way to another, or goes back to the default", async () => {
    server.agents = [{ id: "ag-1", name: "Researcher", model: "retired", reasoningEffort: "high" }];
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    expect(says("agentModel.summary", { agent: "Researcher", from: "retired · High", to: "model-b · High" })).toBe(true);
    screen.press(t("common.cancel"));
    server.spent = 10;
    await refresh();
    change("Researcher");
    screen.press(`retired · ${t("chat.modelEffortDefault")}`);
    screen.press(t("agentModel.review"));
    await approve();
    expect(server.agents[0]).toMatchObject({ model: "retired", reasoningEffort: null });
  });

  it("while new AI requests are blocked the choice is still written, and a pause names the setting that blocks it", async () => {
    setOfflineModeAccessor(() => true);
    try {
      await open();
      change("Researcher");
      screen.press("model-b");
      screen.press(t("agentModel.review"));
      await approve();
      expect(server.agents[0]!.model).toBe("model-b");
      server.spent = 10;
      await refresh();
      screen.press(t("agentModel.pause"));
      ui.alert.mock.calls.at(-1)![2][1].onPress();
      await screen.settle();
      expect(server.status).toBe("ACTIVE");
      expect(ui.alert.mock.calls.at(-1)![1]).toBe(t("chat.errOfflineBlocked"));
    } finally { setOfflineModeAccessor(() => false); }
  });

  it("a lost answer is decided from a fresh read", async () => {
    server.loseAnswer = true;
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    await approve();
    expect(says("agentModel.done", { agent: "Researcher", to: "model-b · Provider default" })).toBe(true);
    expect(agentWrites()).toHaveLength(1);
  });

  it("two presses on approve write once", async () => {
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    const twice = screen.button(t("agentModel.approve"))!.props.onPress;
    twice(); twice();
    await screen.settle(); await screen.settle();
    expect(agentWrites()).toHaveLength(1);
  });

  it("without the right to change there is no control, only the reason", async () => {
    server.canChange = false;
    await open();
    expect(screen.button(`${t("agentModel.change")}: Researcher`)).toBeUndefined();
    expect(says("agentModel.refusal.no-permission")).toBe(true);
  });

  it("a server without the switch shows no model choice, nor does a failed first read; a later failed read says so and can be repeated", async () => {
    server.on = false;
    await open();
    expect(says("agentModel.title")).toBe(false);
    expect(says("limitRaise.title")).toBe(true);
    screen.unmount();
    server.on = true; server.down = true;
    await open();
    expect(says("agentModel.title")).toBe(false);
    server.down = false;
    await refresh();
    expect(says("agentModel.title")).toBe(true);
    server.down = true;
    await refresh();
    expect(says("agentModel.loadFailed")).toBe(true);
    server.down = false;
    screen.press(t("common.retry"));
    await screen.settle();
    expect(says("agentModel.loadFailed")).toBe(false);
    expect(screen.button(`${t("agentModel.change")}: Researcher`)).toBeDefined();
  });

  const UNKNOWN = () => t("agentModel.spendUnknown"), UNREADABLE = () => t("agentModel.refusal.budget-unreadable");
  const whys = () => screen.all().filter(n => n.props.accessibilityRole === "radio").map(n => String(n.props.accessibilityLabel));

  it("a month whose spend is not known yet is said at each closed choice", async () => {
    server.unreadable = true; server.spent = null;
    await open();
    change("Researcher");
    expect(screen.texts()).toContain(UNKNOWN());
    expect(screen.texts()).not.toContain(UNREADABLE());
    expect(whys()).toContain(`model-b. ${UNKNOWN()}`);
  });
  it.each([
    ["the limit cannot be read", null, null],
    ["the limit cannot be read beside a known spend", null, 2],
    ["the spend is known", 10, 2],
  ])("budget-unreadable keeps its words when %s", async (_, limit, spent) => {
    server.unreadable = true; server.limit = limit as number | null; server.spent = spent as number | null;
    await open();
    change("Researcher");
    expect(screen.texts()).toContain(UNREADABLE());
    expect(screen.texts()).not.toContain(UNKNOWN());
  });
  it("another refusal keeps its words in a month whose spend is not known", async () => {
    server.limit = 0; server.spent = null;
    await open();
    change("Researcher");
    expect(screen.texts()).toContain(t("agentModel.refusal.budget"));
    expect(screen.texts()).not.toContain(UNKNOWN());
  });
  it("a choice made before the spend became unknown says so at the review", async () => {
    await open();
    change("Researcher");
    screen.press("model-b");
    server.unreadable = true; server.spent = null;
    await refresh();
    screen.press(t("agentModel.review"));
    await screen.settle();
    expect(screen.texts()).toContain(UNKNOWN());
    expect(screen.texts()).not.toContain(UNREADABLE());
    expect(screen.texts()).not.toContain(t("agentModel.approve"));
  });
  it("the spend becoming unknown before the approval is said, and nothing is written", async () => {
    await open();
    change("Researcher");
    screen.press("model-b");
    screen.press(t("agentModel.review"));
    server.unreadable = true; server.spent = null;
    await approve();
    expect(screen.texts()).toContain(UNKNOWN());
    expect(screen.texts()).not.toContain(UNREADABLE());
    expect(agentWrites()).toEqual([]);
  });
  it("the texts exist in every language", async () => {
    await open();
    for (const key of ["agentModel.title", "agentModel.limitNotice", "agentModel.pauseBody", "agentModel.saving", "agentModel.spendUnknown", "askCompany.loadFailed", "askCompany.unsupported", "askCompany.gone"]) {
      const seen = new Set<string>();
      for (const locale of SUPPORTED_LOCALES) { setLocale(locale, { persist: false }); seen.add(t(key)); }
      expect(seen.size, key).toBe(SUPPORTED_LOCALES.length);
    }
  });
});
