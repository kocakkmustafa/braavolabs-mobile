import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// EK1-08: the real list screen and the real "Save as playbook" section with the real api client, store and
// translations against a synthetic server. Not a device test.
const ui = vi.hoisted(() => ({ on: true, push: vi.fn() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "Pressable", "ScrollView", "RefreshControl", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: ui.push }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./decisionQueueConfig", async original => ({ ...(await original<object>()), get PLAYBOOKS_PHONE() { return ui.on; } }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));

import PlaybooksRoute from "../app/playbooks/index";
import { SavePlaybookSection } from "../components/SavePlaybookSection";
import { PLAYBOOKS_PHONE } from "./decisionQueueConfig";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { blockedKey, capLines, parsePlaybookPage, saveRefusal } from "./playbooks";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const job = (id: string, more: object = {}) => ({
  id, companyId: "co-1", name: `Job ${id}`, description: null, createdAt: "2026-12-23T00:00:00.000Z", stepCount: 2, sourceRunId: "run-1",
  imported: false, cap: { maxUsd: 0.5, maxSteps: 4, timeoutMs: 90_000, warnRatio: 0.8 }, capSource: "run", refusal: null, ...more,
});
let list: (cursor: string | null) => ReturnType<typeof reply>;
let save: () => ReturnType<typeof reply>;
let sent: string[];
let screen: ReturnType<typeof mountScreen> | undefined;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  ui.on = true; ui.push.mockReset(); sent = [];
  list = () => reply({ items: [], nextCursor: null });
  save = () => reply({ id: "new" }, 201);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const u = new URL(String(url), "http://server.invalid");
    const path = u.pathname.replace(/^.*\/api\/v1/, "");
    sent.push(`${init.method ?? "GET"} ${path}${u.search} ${init.body ?? ""}`.trim());
    if (path === "/marketplace/templates/playbooks") return list(u.searchParams.get("cursor"));
    if (path === "/marketplace/templates/playbooks/from-run" && init.method === "POST") return save();
    return reply({ error: "unexpected" }, 500);
  }));
});
afterEach(() => { screen?.unmount(); screen = undefined; vi.unstubAllGlobals(); });

const open = async (node: () => any) => { screen = mountScreen(node); await screen.settle(); return screen; };
const openList = () => open(() => createElement(PlaybooksRoute));
const openRun = (status = "COMPLETED") => open(() => createElement(SavePlaybookSection, { token: "session-A", runId: "run-1", status }));
const says = (key: string, vars?: Record<string, string | number>) => screen!.texts().includes(t(key, vars));

it("is shipped off, and off draws and sends nothing", async () => {
  const real = await vi.importActual<{ PLAYBOOKS_PHONE: boolean }>("./decisionQueueConfig");
  expect(real.PLAYBOOKS_PHONE).toBe(false);
  ui.on = false;
  expect(PLAYBOOKS_PHONE).toBe(false);
  expect((await openRun()).all()).toEqual([]);
  screen!.unmount();
  expect((await openList()).all()).toEqual([]);
  expect(sent).toEqual([]);
});

describe("the list", () => {
  it("shows the limits, opens a startable job and names why another cannot start", async () => {
    list = () => reply({ items: [job("a"), job("b", { imported: true, refusal: "playbook_settings_changed" })], nextCursor: null });
    await openList();
    expect(says("playbook.title")).toBe(false); // the header is mocked
    expect(screen!.texts()).toContain("Steps: 2 · Cost: up to $0.50 · Steps run: up to 4 · Time: up to 1.5 min");
    expect(says("playbook.imported")).toBe(true);
    expect(says("playbook.blocked.settings")).toBe(true);
    const cards = screen!.all().filter(n => n.type === "Pressable");
    expect(cards.map(c => c.props.disabled)).toEqual([false, true]);
    cards[0].props.onPress();
    expect(ui.push.mock.calls).toEqual([["/workflows/a"]]);
  });

  it("reads the next page once more after a failure and never lists a job twice", async () => {
    let down = true;
    list = c => (!c ? reply({ items: [job("a")], nextCursor: "a" }) : down ? reply({ error: "down" }, 500) : reply({ items: [job("a"), job("b")], nextCursor: null }));
    await openList();
    screen!.press(t("playbook.more"));
    await screen!.settle();
    expect(says("playbook.loadFailed")).toBe(true);
    expect(screen!.texts()).toContain("Job a");
    down = false;
    screen!.press(t("common.retry"));
    await screen!.settle();
    expect(screen!.texts().filter(x => x.startsWith("Job "))).toEqual(["Job a", "Job b"]);
    expect(screen!.button(t("playbook.more"))).toBeUndefined();
  });

  it("says that there is none", async () => {
    await openList();
    expect(says("playbook.empty")).toBe(true);
  });

  it("does not send the person to a button this server does not offer", async () => {
    list = () => reply({ error: "Not found" }, 404);
    await openList();
    expect(says("playbook.notOffered")).toBe(true);
    expect(says("playbook.empty")).toBe(false);
  });

  it("shows no job when the answer is not the contract", async () => {
    list = () => reply({ items: [job("a", { cap: { maxUsd: "0.5" } })], nextCursor: null });
    await openList();
    expect(says("playbook.loadFailed")).toBe(true);
    expect(screen!.texts()).not.toContain("Job a");
  });
});

describe("saving a run", () => {
  it("is not offered for an unfinished run, nor by a server without playbooks", async () => {
    await openRun("FAILED");
    expect(sent).toEqual([]);
    screen!.unmount();
    list = () => reply({ error: "Not found" }, 404);
    await openRun();
    expect(screen!.all()).toEqual([]);
  });

  it("saves once for two presses and is then finished", async () => {
    await openRun();
    const twice = screen!.button(t("playbook.save"))!.props.onPress;
    twice(); twice();
    await screen!.settle();
    expect(sent.filter(s => s.startsWith("POST"))).toEqual(['POST /marketplace/templates/playbooks/from-run {"runId":"run-1"}']);
    expect(says("playbook.saved")).toBe(true);
    expect(screen!.button(t("playbook.save"))!.props.disabled).toBe(true);
  });

  it("shows the server's reason and can be tried again", async () => {
    save = () => reply({ error: "x", code: "playbook_capture_delivery_not_approved" }, 409);
    await openRun();
    screen!.press(t("playbook.save"));
    await screen!.settle();
    expect(says("playbook.notSaved.delivery")).toBe(true);
    save = () => reply({ error: "x", code: "playbook_capture_already_saved" }, 409);
    screen!.press(t("playbook.save"));
    await screen!.settle();
    expect(says("playbook.savedAlready")).toBe(true);
  });
});

it("writes the limits in the person's language", () => {
  setLocale("de", { persist: false });
  expect(capLines({ maxTokens: 12_500, timeoutMs: 100_000 })).toEqual([["playbook.cap.tokens", "12.500"], ["playbook.cap.time", "1,67"]]);
  setLocale("en", { persist: false });
  expect(capLines({ maxUsd: 0.00003 })).toEqual([["playbook.cap.usd", "$0.00003"]]);
});

it("knows every reason of the server, takes an unknown one safely, and has every text in every language", () => {
  expect(blockedKey("constructor")).toBe("playbook.blocked.damaged");
  expect(saveRefusal(409, "playbook_capture_constructor").key).toBe("playbook.notSaved.failed");
  expect(saveRefusal(403, undefined)).toEqual({ key: "playbook.notSaved.failed", done: false });
  for (const status of [0, 502]) expect(saveRefusal(status, undefined)).toEqual({ key: "playbook.notSaved.unknown", done: false });
  expect(capLines(null)).toEqual([]);
  expect(() => parsePlaybookPage({ items: [] })).toThrow();
  const keys = [
    ...["definition", "agents", "settings", "permissions"].map(k => blockedKey(`playbook_${k}_changed`)), blockedKey("playbook_damaged"),
    ...["not_completed", "step_failed", "not_by_person", "approval_open", "delivery_not_approved", "over_limits", "budget_invalid", "job_changed",
      "agents_changed", "settings_changed", "permissions_changed", "is_playbook", "archived", "not_owner", "already_saved", "busy"]
      .map(c => saveRefusal(409, `playbook_capture_${c}`).key),
    "playbook.notSaved.unknown", "playbook.notOffered",
    ...capLines({ maxUsd: 1, maxSteps: 1, maxTokens: 1, timeoutMs: 1, maxRetries: 1 }).map(([k]) => k),
  ];
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(typeof locale === "string" ? locale : (locale as any).code, { persist: false });
    for (const k of keys) expect(t(k), `${JSON.stringify(locale)} ${k}`).not.toBe(k);
  }
  setLocale("en", { persist: false });
});
