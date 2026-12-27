import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// KOD-02 / MOB-06: the real workflow screen with its real picker, budget field, api client, store and translations: machine,
// company and budget in one launch. The server is synthetic but keeps the platform's rules (modules/run/computer-target.md):
// names, who may start, 409 COMPUTER_UNAVAILABLE for a removed computer, `/run` refused for a computer task. Not a device test.
const ui = vi.hoisted(() => ({ pushed: [] as string[], alerts: [] as string[], spoken: [] as string[], focused: true }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "ActivityIndicator", "KeyboardAvoidingView"].map(n => [n, n])),
  Animated: { View: "AnimatedView", Value: class { interpolate() { return 0; } }, timing: () => ({ start: () => {} }), parallel: () => ({ start: () => {} }) },
  Easing: { out: () => 0, cubic: 0 }, Keyboard: { isVisible: () => false },
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  Alert: { alert: (_title: string, text: string) => { ui.alerts.push(text); } }, AccessibilityInfo: { announceForAccessibility: (text: string) => { ui.spoken.push(text); } }, NativeModules: {},
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { addListener: () => () => {}, isFocused: () => ui.focused };
  const router = { push: (p: string) => { ui.pushed.push(p); }, back: () => {} };
  return { useLocalSearchParams: () => ({ id: "p1" }), useNavigation: () => navigation, useRouter: () => router };
});
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "s", Error: "e" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./useRevealAboveKeyboard", () => ({ useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }) }));
// Neighbours with no part in this path.
for (const name of ["Icon", "MeshBackground", "BackHeader", "DigestCard", "RunCostConsentSheet", "StatusPill", "EmptyState", "SectionHead"]) {
  vi.doMock(`../components/${name}`, () => ({ [name]: () => null }));
}
vi.mock("../components/Skeleton", () => ({ Skeleton: "Skeleton" }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/GlassCard", () => ({ GlassCard: "GlassCard" }));
vi.mock("../components/Button", () => ({ Button: "Pressable" }));

import { api } from "./api";
import { codeTaskSpoken } from "./codeTaskSpoken";
import { computerName, parseComputers, refusalKey, taskWork } from "./computerTarget";
import { setLocale, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const { default: Workflow } = await import("../app/workflows/[id]");

const MAC = "11111111-2222-4333-8444-aaaaaaaaaaaa", LAPTOP = "11111111-2222-4333-8444-bbbbbbbbbbbb";
const WORK = { text: `{ "kind": "computer.remote-exec", "command": "ls" }`, hash: "a1".repeat(32) };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
type Row = { computerId: string; name: string | null; app: null; enrolledAt: string; revoked: false };
const row = (computerId: string, name: string | null): Row => ({ computerId, name, app: null, enrolledAt: "2026-12-22T10:00:00.000Z", revoked: false });
let server: {
  computerTask: boolean | undefined; company: string; computers: Row[] | "down" | "nonsense"; owner: boolean;
  /** Runs when the start arrives, before the server judges it. */
  race: () => void;
  /** What the server says it started for; null leaves the field out. */
  answers: (asked: string) => string | null; nameDown: number | null;
  work: typeof WORK | null;
};
let sent: { method: string; path: string; body: any }[];
let screen: ReturnType<typeof mountScreen> | null;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  vi.stubEnv("EXPO_PUBLIC_COMPUTER_TARGET", "1");
  useAppStore.getState().setAuth(randomUUID(), "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  useAppStore.setState({ aiConsentAt: "2026-12-22T00:00:00.000Z" } as never);
  ui.pushed = []; ui.alerts = []; ui.spoken = []; ui.focused = true; sent = []; screen = null;
  server = { computerTask: true, company: "ACTIVE", computers: [row(MAC, "Studio Mac"), row(LAPTOP, "Laptop")], owner: true, race: () => {}, answers: asked => asked, nameDown: null, work: WORK };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").replace(/\?once=[0-9a-f-]{36}$/, ""); // the id of one press: paidOnce.test.ts
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    sent.push({ method, path, body });
    if (path === "/pipelines/p1") {
      return reply({ id: "p1", companyId: "c1", company: { status: server.company }, name: "Tidy the inbox", description: null, status: "ACTIVE", steps: [], createdAt: "", ...(server.computerTask === undefined ? {} : { computerTask: server.computerTask, computerWork: server.computerTask ? server.work : null }) });
    }
    if (path === "/executor/v1/computers") {
      if (server.computers === "down") return reply({ error: "down" }, 500);
      return reply(server.computers === "nonsense" ? { computers: "x" } : { computers: server.computers, truncated: false });
    }
    if (method === "PATCH" && path.startsWith("/executor/v1/computers/")) {
      const found = (server.computers as Row[]).find(c => path.endsWith(c.computerId));
      if (server.nameDown === 0) throw new TypeError("Network request failed");
      if (!found || server.nameDown) return reply({ error: "refused" }, server.nameDown ?? 409);
      found.name = body.name;
      return reply(found);
    }
    if (path === "/pipelines/p1/run-on-computer") {
      server.race();
      if (!server.computerTask) return reply({ error: "no", code: "COMPUTER_TASK_REQUIRED" }, 409);
      if (body.workHash !== server.work?.hash) return reply({ error: "no", code: "COMPUTER_TASK_CHANGED" }, 409);
      if (!server.owner) return reply({ error: "no", code: "COMPUTER_OWNER_REQUIRED" }, 403);
      if (server.company !== "ACTIVE") return reply({ error: "no", code: "COMPANY_NOT_ACTIVE" }, 409);
      if (!(server.computers as Row[]).some(c => c.computerId === body.targetComputerId)) return reply({ error: "no", code: "COMPUTER_UNAVAILABLE" }, 409);
      const named = server.answers(body.targetComputerId);
      return reply({ id: "run-1", pipelineId: "p1", companyId: "c1", status: "PENDING", ...(named === null ? {} : { targetComputerId: named }) }, 201);
    }
    if (path === "/pipelines/p1/run") return server.computerTask ? reply({ error: "no" }, 409) : reply({ id: "run-2", pipelineId: "p1", companyId: "c1", status: "PENDING" }, 201);
    return reply({ error: "Not found" }, 404);
  }));
});
afterEach(() => { screen?.unmount(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); setLocale("en", { persist: false }); });

async function open() {
  screen = mountScreen(() => createElement(Workflow));
  await screen.settle(); await screen.settle();
  return screen;
}
const starts = () => sent.filter(s => s.method === "POST").map(s => [s.path, s.body]);
const says = (key: string) => screen!.texts().includes(t(key));
const RUN = () => t("workflowDetail.runPipeline");
const spokenRow = (name: string, id: string) => `${name}, ${codeTaskSpoken("rowId", { id })}`;
function choose(name: string, shortId: string) {
  screen!.press(spokenRow(name, shortId));
  screen!.press(codeTaskSpoken("confirmAction", { label: name, id: shortId }));
}
const type = (label: string, text: string) => screen!.all().find(n => n.type === "TextInput" && n.props.accessibilityLabel === label)!.props.onChangeText(text);
async function run() { screen!.press(RUN()); await screen!.settle(); await screen!.settle(); }

describe("a launch for a chosen computer", () => {
  it("sends the confirmed computer, the company's own workflow and the budget in one request, and opens the run", async () => {
    await open();
    expect(says("codeTask.approveLater")).toBe(true);
    expect(screen!.texts().join("")).toContain(`\u200e${WORK.text}`);
    choose("Laptop", "bbbbbbbbbbbb");
    type(t("launch.budgetLabel"), "2.50");
    await run();
    expect(starts()).toEqual([["/pipelines/p1/run-on-computer", { targetComputerId: LAPTOP, workHash: WORK.hash, budget: { maxUsd: 2.5 } }]]);
    expect(ui.pushed).toEqual(["/runs/run-1"]);
    // The workflow and the list are read again between the tap and the start.
    const last = sent.map(s => s.path).lastIndexOf("/pipelines/p1/run-on-computer");
    expect(sent.slice(last - 2, last).map(s => s.path)).toEqual(["/pipelines/p1", "/executor/v1/computers"]);
  });

  it("draws doubled spaces, edge spaces and tabs of the work as signs", async () => {
    server.work = { ...WORK, text: "rm  a\tb " };
    await open();
    expect(screen!.texts()).toContain("‎rm⁦␣⁩⁦␣⁩a⁦⇥⁩b⁦␣⁩");
  });

  it("starts nothing without a choice, and nothing before the id is confirmed", async () => {
    await open();
    await run();
    expect(says("codeTask.chooseFirst")).toBe(true);
    expect(ui.spoken).toEqual([t("codeTask.chooseFirst")]);
    screen!.press(spokenRow("Laptop", "bbbbbbbbbbbb"));
    expect(says("codeTask.chooseFirst")).toBe(false);
    await run();
    expect(starts()).toEqual([]);
    expect(ui.pushed).toEqual([]);
  });

  it("starts nothing for a budget that is no number, or a company that was paused", async () => {
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    type(t("launch.budgetLabel"), "abc");
    await run();
    expect(says("launch.budgetInvalid")).toBe(true);
    type(t("launch.budgetLabel"), "");
    server.company = "PAUSED";
    await run();
    expect(says("workflowDetail.companyPaused")).toBe(true);
    expect(starts()).toEqual([]);
  });

  it("a computer removed before the tap stops on the phone; it must be chosen again, never another one instead", async () => {
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    server.computers = [row(MAC, "Studio Mac")];
    await run();
    expect(says("codeTask.gone")).toBe(true);
    await run();
    expect(starts()).toEqual([]);
  });

  it("a computer removed while the start is under way is refused by the server and named so", async () => {
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    server.race = () => { server.computers = [row(MAC, "Studio Mac")]; };
    await run();
    expect(starts()).toHaveLength(1);
    expect(says("codeTask.gone")).toBe(true);
    expect(screen!.button(spokenRow("Laptop", "bbbbbbbbbbbb"))).toBeUndefined();
    expect(ui.pushed).toEqual([]);
  });

  it("says who may start work on a computer", async () => {
    server.owner = false;
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    await run();
    expect(says("codeTask.ownerRequired")).toBe(true);
  });

  it.each([["another computer", () => MAC], ["none", () => null]])("does not open a run the server says it started for %s", async (_name, answers) => {
    server.answers = answers;
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    await run();
    expect(starts()).toHaveLength(1);
    expect(ui.pushed).toEqual([]);
    expect(says("chat.startUnconfirmed")).toBe(true);
  });

  it.each([["the answer is lost", () => { throw new TypeError("Network request failed"); }],
    ["the person has left", () => { ui.focused = false; throw new TypeError("Network request failed"); }]])("says that a run may exist when %s, and sends nothing again", async (_name, race) => {
    server.race = race;
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    await run();
    expect(starts()).toHaveLength(1);
    expect(ui.pushed).toEqual([]);
    if (ui.focused) expect(says("chat.startUnconfirmed")).toBe(true);
    expect(ui.alerts).toEqual(ui.focused ? [] : [t("chat.startUnconfirmed")]);
  });

  it("starts only the work on the screen: changed before the tap, changed on the way, or not told by the server", async () => {
    const next = { text: `{ "command": "rm" }`, hash: "b2".repeat(32) };
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    server.work = next;
    await run();
    expect(says("codeTask.changed")).toBe(true);
    expect(starts()).toEqual([]);
    expect(screen!.texts().join("")).toContain(`\u200e${next.text}`);
    server.race = () => { server.work = WORK; };
    await run();
    expect(starts()).toEqual([["/pipelines/p1/run-on-computer", { targetComputerId: LAPTOP, workHash: next.hash }]]);
    expect(says("codeTask.changed")).toBe(true);
    await screen!.settle();
    expect(screen!.texts().join("")).toContain(`\u200e${WORK.text}`);
    screen!.unmount();
    server.work = null;
    await open();
    choose("Laptop", "bbbbbbbbbbbb");
    await run();
    expect(starts()).toHaveLength(1);
    expect(ui.pushed).toEqual([]);
  });

  it("an unreadable list starts nothing and can be read again", async () => {
    for (const bad of ["down", "nonsense"] as const) {
      server.computers = bad;
      await open();
      expect(says("codeTask.listUnavailable")).toBe(true);
      await run();
      expect(starts()).toEqual([]);
      server.computers = [row(MAC, "Studio Mac")];
      screen!.press(t("common.retry"));
      await screen!.settle();
      expect(screen!.button(spokenRow("Studio Mac", "aaaaaaaaaaaa"))).toBeDefined();
      screen!.unmount();
    }
  });
});

describe("a computer without a name", () => {
  it("cannot be chosen until the person names it; a name that passes for an id is not sent", async () => {
    server.computers = [row(MAC, null)];
    await open();
    expect(screen!.all().filter(n => n.props.accessibilityRole === "radio").map(n => n.props.disabled)).toEqual([true]);
    expect(says("codeTask.rowUnnamed")).toBe(true);
    const field = codeTaskSpoken("nameLabel", { id: "aaaaaaaaaaaa" });
    type(field, "bbbbbbbbbbbb");
    screen!.press(t("codeTask.nameSave"));
    expect(says("codeTask.nameRefused")).toBe(true);
    expect(sent.some(s => s.method === "PATCH")).toBe(false);
    // No connection at all, a refusal, a fault: each keeps the form and what was typed, and says which it was.
    type(field, "Studio Mac");
    for (const [status, key] of [[0, "nameFailed"], [409, "nameDenied"], [500, "nameFailed"]] as const) {
      server.nameDown = status;
      screen!.press(t("codeTask.nameSave"));
      await screen!.settle();
      expect(says(`codeTask.${key}`)).toBe(true);
      expect(screen!.all().find(n => n.type === "TextInput" && n.props.accessibilityLabel === field)!.props.value).toBe("Studio Mac");
    }
    server.nameDown = null;
    screen!.press(t("codeTask.nameSave"));
    await screen!.settle();
    choose("Studio Mac", "aaaaaaaaaaaa");
    await run();
    expect(starts()).toEqual([["/pipelines/p1/run-on-computer", { targetComputerId: MAC, workHash: WORK.hash }]]);
  });
});

it("a typed computer name comes back when the same account signs in after the server ended its session", async () => {
  server.computers = [row(MAC, null), row(LAPTOP, null)];
  const enter = (user: string) => {
    useAppStore.getState().setAuth(randomUUID(), `tenant-${user}`, { id: user, email: `${user}@example.invalid`, name: user }, randomUUID());
    useAppStore.setState({ aiConsentAt: "2026-12-22T00:00:00.000Z" } as never);
  };
  const names = () => screen!.all().filter(n => n.type === "TextInput" && n.props.placeholder === t("codeTask.namePlaceholder")).map(n => n.props.value);
  enter("A");
  // The root draws every screen anew for each session.
  screen = mountScreen(() => createElement(Workflow, { key: useAppStore.getState().sessionGeneration } as object));
  await screen.settle(); await screen.settle();
  type(codeTaskSpoken("nameLabel", { id: "aaaaaaaaaaaa" }), "Studio Mac");
  expect(names()).toEqual(["Studio Mac", ""]);
  const healthy = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "ended" }, 401)));
  await api.me(useAppStore.getState().token!).catch(() => {});
  vi.stubGlobal("fetch", healthy);
  expect(useAppStore.getState().token).toBeNull();
  await screen.settle();
  enter("A");
  await screen.settle(); await screen.settle();
  expect(names()).toEqual(["Studio Mac", ""]);
});

describe("everything else stays as it was", () => {
  const oldStart = [["/pipelines/p1/run", { input: {} }]];
  it("the phone's switch off: no computer is read or shown, whatever the server says", async () => {
    vi.stubEnv("EXPO_PUBLIC_COMPUTER_TARGET", "");
    server.computerTask = undefined;
    await open();
    await run();
    expect(starts()).toEqual(oldStart);
    server.computerTask = true;
    screen!.unmount();
    await open();
    expect(says("codeTask.title")).toBe(false);
    expect(sent.some(s => s.path.startsWith("/executor"))).toBe(false);
  });

  it("the server's switch off, or a workflow that runs on the server: the old start", async () => {
    for (const computerTask of [undefined, false]) {
      sent = [];
      server.computerTask = computerTask;
      await open();
      await run();
      expect(starts()).toEqual(oldStart);
      expect(sent.some(s => s.path.startsWith("/executor"))).toBe(false);
      screen!.unmount();
    }
  });

  it("a workflow that changed sides since the person looked starts nothing", async () => {
    server.computerTask = false;
    await open();
    server.computerTask = true;
    await run();
    expect(says("codeTask.changed")).toBe(true);
    expect(says("codeTask.title")).toBe(true);
    choose("Laptop", "bbbbbbbbbbbb");
    server.computerTask = false;
    ui.spoken.length = 0;
    await run();
    expect(says("codeTask.changed")).toBe(true);
    // Heard as well, although the workflow is no longer a computer task.
    expect(ui.spoken).toContain(t("codeTask.changed"));
    expect(starts()).toEqual([]);
  });
});

describe("reading the server", () => {
  it("takes only a whole list, and an entry without a name keeps an empty one", () => {
    expect(parseComputers({ computers: [row(MAC, null)] })).toEqual([{ computerId: MAC, label: "", revoked: false }]);
    for (const bad of [null, {}, [], { computers: {} }, { computers: [null] }, { computers: [{ computerId: 1, name: null }] }, { computers: [{ computerId: MAC }] }]) expect(parseComputers(bad)).toBeNull();
  });
  it("a name is what will be shown", () => {
    expect(computerName("  Office\u200b  Mac ")).toBe("Office Mac");
    expect(computerName("x".repeat(64))).toHaveLength(64);
    for (const bad of ["", "  ", "---", "aaaaaaaaaaaa", "x".repeat(65)]) expect(computerName(bad), bad).toBeNull();
  });
  it("takes the work only whole", () => {
    expect(taskWork({ computerWork: WORK })).toEqual(WORK);
    for (const bad of [undefined, null, {}, { ...WORK, text: "" }, { ...WORK, hash: "x" }, { text: WORK.text }, { hash: WORK.hash }]) expect(taskWork({ computerWork: bad })).toBeNull();
  });
  it("knows only the refusals about the computer", () => {
    expect(refusalKey({ code: "COMPANY_NOT_ACTIVE" })).toBeNull();
    expect(refusalKey({})).toBeNull();
  });
});
