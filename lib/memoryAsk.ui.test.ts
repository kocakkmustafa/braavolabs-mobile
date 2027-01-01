import { randomUUID } from "node:crypto";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real run screen with the real api client, store, texts and questions. The server is synthetic and keeps the rules of
// the real one (modules/memory/options.ts and capture.ts there). Not a device test: it proves nothing about how it looks.
vi.hoisted(() => { process.env.EXPO_PUBLIC_MEMORY_ASK = "1"; });
const native = vi.hoisted(() => ({ said: [] as string[], polls: new Map<number, { load: () => unknown; enabled: boolean }>() }));
vi.mock("expo-video", () => ({ useVideoPlayer: () => ({}), VideoView: "VideoView" }));
vi.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: {} }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "RefreshControl"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: (text: string) => native.said.push(text), isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Alert: { alert: () => {} }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: () => {}, replace: () => {}, back: () => {} };
  return { router, useNavigation: () => navigation, useRouter: () => router, useLocalSearchParams: () => ({ id: "run-1" }), useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-crypto", () => ({ digest: async () => new ArrayBuffer(32), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useFocusPoll", () => ({ useFocusPoll: (load: () => unknown, { intervalMs, enabled = true }: any) => {
  native.polls.set(intervalMs, { load, enabled });
  useEffect(() => { if (enabled) void load(); }, [enabled]);
} }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/BrandMascot", () => ({ BrandMascot: () => null }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => createElement("View", { testID: "report" }) }));
vi.mock("../components/RunChat", () => ({ RunChat: () => null }));
vi.mock("./offlineFallback", () => ({ withOfflineFallback: async (fn: any) => ({ ran: true, result: await fn() }) }));

import RunScreen from "../app/runs/[id]";
import { getLocale, setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { ASKS, MemoryAsk, parseAsks, parseConsent, runMemoryState } from "./memoryAsk";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const T0 = "2026-12-31T08:00:00.000Z";
const ALL = ASKS.map(name => { const cut = name.lastIndexOf("_"); return { origin: name.slice(0, cut), type: name.slice(cut + 1) }; });
const FACT = ALL[0]!, EVENT = ALL[1]!, HANDOFF = ALL[5]!;
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const keyOf = ({ origin, type }: { origin: string; type: string }) => `${origin}_${type}`;

/** What the real server holds: one row of decisions per question, compared and swapped. */
class Server {
  run: any = { id: "run-1", companyId: "company-1", status: "RUNNING", createdAt: T0, steps: [], approvals: [], pipeline: { id: "p1", name: "Report" } };
  asks: { origin: string; type: string }[] = [FACT];
  capture = true;
  old = false;
  kept: string[] = [];
  sent: { path: string; body?: any }[] = [];
  consents = new Map<string, { revision: string; state: string; expiresAtMs: number }>();
  /** One answer to the next request that fits, in place of the server's own; "lost": it is done, and nobody hears of it. */
  next: { when: (path: string, body?: any) => boolean; as: "down" | "lost" | "late" | 401; then?: () => void }[] = [];
  release: (() => void)[] = [];

  state(ask: { origin: string; type: string }) {
    const held = this.consents.get(keyOf(ask));
    const state = !held ? "NONE" : held.state === "ACCEPT" && held.expiresAtMs <= Date.now() ? "EXPIRED" : held.state;
    return { version: "memory-capture.v1", revision: held?.revision ?? null, expiresAtMs: held?.expiresAtMs ?? 0, state };
  }
  put(ask: { origin: string; type: string }, state: string, expiresAtMs = 0) { this.consents.set(keyOf(ask), { revision: randomUUID(), state, expiresAtMs }); }
  /** An agent of the run wants to keep something, as `automatedCapture` decides it. */
  agentKeeps(ask: { origin: string; type: string }, text: string) {
    if (this.state(ask).state !== "ACCEPT") return false;
    this.put(ask, "USED");
    this.kept.push(text);
    return true;
  }
  private answer(path: string, body?: any): [unknown, number] {
    if (path.startsWith("/runs/run-1")) return [this.run, 200];
    if (this.old || !path.startsWith("/memory/")) return [{ error: "Not found" }, 404];
    if (path === "/memory/options?companyId=company-1&runId=run-1") {
      const { capture } = this;
      return [{ version: "memory-options.v1", companyId: "company-1", read: false, review: false, edit: false, capture, recovery: false, asks: capture ? this.asks : [] }, 200];
    }
    if (path !== "/memory/capture-consent") return [{ error: "Not found" }, 404];
    const fields = body.action === "STATUS" ? "action,companyId,origin,runId,type,version" : "action,companyId,confirmed,origin,revision,runId,type,version";
    if (Object.keys(body).sort().join() !== fields || body.version !== "memory-capture.v1" || body.companyId !== "company-1" || body.runId !== "run-1") return [{ error: "Invalid" }, 400];
    if (body.action !== "STATUS") {
      const held = this.state(body);
      if (body.confirmed !== true || body.revision !== held.revision || (body.action === "REVOKE" && held.state !== "ACCEPT")) return [{ error: "Capture decision changed" }, 409];
      this.put(body, body.action, body.action === "ACCEPT" ? Date.now() + 300_000 : 0);
    }
    return [this.state(body), 200];
  }
  fetch = vi.fn(async (url: string, init?: { body?: string }) => {
    const path = String(url).replace(/^.*\/api\/v1/, ""), body = init?.body ? JSON.parse(init.body) : undefined;
    if (path.startsWith("/memory/")) this.sent.push({ path, body });
    const found = this.next.findIndex(one => one.when(path, body));
    const { as, then } = found < 0 ? {} : this.next.splice(found, 1)[0]!;
    if (as === "down") throw new TypeError("synthetic disconnect");
    if (as === 401) return reply({ error: "Token expired" }, 401);
    const [answer, status] = this.answer(path, body);
    then?.();
    if (as === "lost") throw new TypeError("synthetic disconnect");
    if (as === "late") await new Promise<void>(done => this.release.push(done));
    return reply(structuredClone(answer), status);
  });
  answers = () => this.sent.filter(({ body }) => body && body.action !== "STATUS").map(({ body }) => body.action);
  looks = () => this.sent.filter(({ body }) => body?.action === "STATUS").length;
}
let server: Server;
let screen: ReturnType<typeof mountScreen>;
let skipped = 0;
const pass = (ms: number) => { skipped += ms; };
const consent = (_path: string, body?: any) => body?.action === "STATUS";
const answering = (_path: string, body?: any) => !!body && body.action !== "STATUS";

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  skipped = 0;
  const now = performance.now.bind(performance), date = Date.now.bind(Date);
  vi.spyOn(performance, "now").mockImplementation(() => now() + skipped);
  vi.spyOn(Date, "now").mockImplementation(() => date() + skipped);
  native.said.length = 0;
  native.polls.clear();
  server = new Server();
  vi.stubGlobal("fetch", server.fetch);
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const section = () => screen.all().find(n => n.props.testID === "run-memory-ask");
const open = async (settled = true) => { screen = mountScreen(() => createElement(RunScreen)); await screen.settle(); if (settled) pass(1_000); };
/** The run is read again, as every four seconds. */
const readRun = async () => { await native.polls.get(4_000)!.load(); await screen.settle(); };
/** The section looks again, as every fifteen seconds and whenever the app comes to the front. */
const poll = async () => { await native.polls.get(15_000)!.load(); await screen.settle(); };
const what = (ask: { origin: string; type: string }) => t(`memoryAsk.what.${keyOf(ask)}`);
const named = (does: string, ask = FACT) => `${t(does === "retry" ? "common.retry" : `memoryAsk.${does}`)}: ${what(ask)}`;
const tap = async (does: string, ask = FACT) => { screen.press(named(does, ask)); await screen.settle(); };
const layout = (node: any, y: number, height: number) => node.props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 358, height } } });
const calls = (error: string | null) => [{ id: "s1", name: "Write", stepIndex: 0, status: "COMPLETED", toolCalls: [{ id: "c1", toolName: "store_memory", status: error ? "FAILED" : "COMPLETED", error }] }];

describe("nothing is kept without a yes", () => {
  it("asks on the run screen, and looking alone gives no yes", async () => {
    await open();
    await poll();
    expect(screen.texts()).toEqual(expect.arrayContaining([t("memoryAsk.title"), t("memoryAsk.help"), "A fact", t("memoryAsk.allow")]));
    expect(server.answers()).toEqual([]);
    expect(server.agentKeeps(FACT, "a fact")).toBe(false);
    expect(server.kept).toEqual([]);
    expect(native.said).toEqual([t("memoryAsk.title")]);
  });

  it("a yes is good for one entry, and the page says so when it is used", async () => {
    await open();
    await tap("allow");
    const until = new Date(server.state(FACT).expiresAtMs).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
    expect(screen.texts()).toContain(`Allowed until ${until}`);
    expect(native.said.at(-1)).toBe(`A fact. Allowed until ${until}`);
    expect(server.agentKeeps(FACT, "one")).toBe(true);
    expect(server.agentKeeps(FACT, "two")).toBe(false);
    server.run = { ...server.run, steps: calls(null) };
    await readRun();
    expect(screen.texts()).toContain(t("memoryAsk.used"));
    expect(screen.button(named("allow"))).toBeTruthy();
    expect(server.kept).toEqual(["one"]);
    expect(server.answers()).toEqual(["ACCEPT"]);
  });

  it("a yes can be taken back", async () => {
    await open();
    await tap("allow");
    pass(1_000);
    await tap("revoke");
    expect(server.state(FACT).state).toBe("REVOKE");
    expect(server.agentKeeps(FACT, "late")).toBe(false);
    expect(screen.button(named("allow"))).toBeTruthy();
  });

  it("a yes runs out by itself, and the next look says it", async () => {
    await open();
    await tap("allow");
    pass(300_001);
    await poll();
    expect(screen.texts()).toContain(t("memoryAsk.expired"));
    expect(server.agentKeeps(FACT, "late")).toBe(false);
  });

  it("says when an agent wanted to keep something and had no yes", async () => {
    await open();
    expect(screen.texts()).not.toContain(t("memoryAsk.refused"));
    server.run = { ...server.run, steps: calls("Memory capture requires current consent") };
    await readRun();
    expect(screen.texts()).toContain(t("memoryAsk.refused"));
    const shown = screen.texts();
    expect(shown.indexOf(t("memoryAsk.refused"))).toBeGreaterThan(shown.indexOf(t("memoryAsk.allow")));
  });
});

describe("where nothing may be asked, the run screen stays as it was", () => {
  const quiet = async () => {
    await poll();
    expect(section()).toBeUndefined();
    expect(screen.texts().filter(text => text === t("memoryAsk.title"))).toHaveLength(1); // the place of the line at the top
    expect(screen.all().find(n => n.props.accessibilityElementsHidden)?.props).toMatchObject({ accessible: false, disabled: true, style: { opacity: 0 } });
    expect(native.said).toEqual([]);
    expect(server.answers()).toEqual([]);
  };
  it("an older server without the routes is asked once", async () => {
    server.old = true;
    await open();
    await quiet();
    server.run = { ...server.run, status: "PAUSED" };
    await readRun();
    await quiet();
    expect(server.sent).toHaveLength(1);
  });
  it.each([
    ["the switch of the server is off", () => { server.capture = false; }, 1],
    ["the server names nothing", () => { server.asks = []; }, 1],
    ["the run is over", () => { server.run.status = "COMPLETED"; }, 0],
    ["the run was cancelled", () => { server.run.status = "CANCELLED"; }, 0],
    ["the run names no company", () => { delete server.run.companyId; }, 0],
  ])("%s", async (_, set, requests) => {
    set();
    await open();
    await quiet();
    expect(server.sent).toHaveLength(requests);
  });
  it("a run that turns out to be another company's is not asked about any more", async () => {
    await open();
    server.run = { ...server.run, companyId: "company-2", status: "PAUSED" };
    await readRun();
    await poll();
    expect(screen.button(named("allow"))).toBeUndefined();
    expect(server.sent.filter(({ path, body }) => path.includes("company-2") || body?.companyId === "company-2")).toEqual([]);
  });
  it("an answer about another company, of another version or with an unknown question asks nothing", () => {
    const good = { version: "memory-options.v1", companyId: "c", capture: true, asks: [FACT, { origin: "from_later", type: "SEMANTIC" }, null, 5] };
    expect(parseAsks(good, "c")?.map(ask => ask.name)).toEqual(["store_memory_SEMANTIC"]);
    for (const bad of [null, [], { ...good, companyId: "d" }, { ...good, version: "memory-options.v2" }, { ...good, capture: "true" }, { ...good, asks: {} }]) expect(parseAsks(bad, "c")).toBeNull();
  });
  it("an unknown answer about consent is no answer", () => {
    const good = { version: "memory-capture.v1", revision: randomUUID(), state: "ACCEPT", expiresAtMs: 5 };
    expect(parseConsent(good).state).toBe("ACCEPT");
    for (const bad of [null, { ...good, version: "x" }, { ...good, more: 1 }, { ...good, state: "YES" }, { ...good, revision: "x" }, { ...good, revision: null }, { ...good, expiresAtMs: "5" }]) expect(() => parseConsent(bad)).toThrow();
  });
});

describe("one tap, one answer", () => {
  it("a second tap while the answer is on its way, and one just after it, do nothing", async () => {
    await open();
    server.next.push({ when: answering, as: "late" });
    const button = screen.button(named("allow"))!;
    button.props.onPress();
    button.props.onPress();
    await screen.settle();
    expect(screen.button(named("allow"))!.props.disabled).toBe(true);
    server.release.forEach(done => done());
    await screen.settle();
    await tap("revoke"); // the button has just come to mean the other answer
    expect(server.answers()).toEqual(["ACCEPT"]);
    expect(server.state(FACT).state).toBe("ACCEPT");
    pass(1_000);
    await tap("revoke");
    expect(server.answers()).toEqual(["ACCEPT", "REVOKE"]);
  });

  it("a tap meant for Take back gives no new yes when the yes was used just before", async () => {
    await open();
    await tap("allow");
    pass(5_000);
    server.agentKeeps(FACT, "one");
    await poll();
    await tap("allow");
    expect(server.answers()).toEqual(["ACCEPT"]);
  });

  it("Try again only looks, also when it is tapped twice", async () => {
    server.next.push({ when: consent, as: "down" });
    await open();
    expect(screen.texts()).toContain(t("memoryAsk.failed"));
    await tap("retry");
    await tap("allow");
    expect(server.answers()).toEqual([]);
    expect(screen.texts()).not.toContain(t("memoryAsk.failed"));
  });

  it("a look that began before an answer never takes its place", async () => {
    await open();
    pass(60_000);
    server.next.push({ when: consent, as: "late" });
    void native.polls.get(15_000)!.load();
    await screen.settle();
    await tap("allow");
    expect(screen.button(named("revoke"))).toBeTruthy();
    server.release.forEach(done => done());
    await screen.settle();
    expect(screen.button(named("revoke"))).toBeTruthy();
  });

  it("an answer whose confirmation was lost is looked at, not given again", async () => {
    await open();
    server.next.push({ when: answering, as: "lost" });
    await tap("allow");
    expect(screen.button(named("revoke"))).toBeTruthy();
    expect(screen.texts()).not.toContain(t("memoryAsk.failed"));
    expect(server.answers()).toEqual(["ACCEPT"]);
  });

  it("no look begins while an answer is on its way", async () => {
    await open();
    pass(60_000);
    server.next.push({ when: answering, as: "late" });
    screen.press(named("allow"));
    const before = server.looks();
    await poll();
    expect(server.looks()).toBe(before);
    server.release.forEach(done => done());
    await screen.settle();
    expect(screen.button(named("revoke"))).toBeTruthy();
  });

  it("a lost yes that was used at once did go through", async () => {
    await open();
    server.next.push({ when: answering, as: "lost", then: () => server.agentKeeps(FACT, "one") });
    await tap("allow");
    expect(screen.texts()).toContain(t("memoryAsk.used"));
    expect(server.kept).toEqual(["one"]);
    expect(screen.texts()).not.toContain(t("memoryAsk.failed"));
  });

  it("what changed elsewhere in the meantime is shown and not overruled", async () => {
    await open();
    server.put(FACT, "REJECT");
    await tap("allow");
    expect(server.state(FACT).state).toBe("REJECT");
    expect(screen.texts()).toContain(t("memoryAsk.failed"));
    await tap("allow"); // now on what the person sees
    expect(server.state(FACT).state).toBe("ACCEPT");
    expect(screen.texts()).not.toContain(t("memoryAsk.failed"));
  });

  it.each([
    ["used", () => server.agentKeeps(FACT, "one")],
    ["expired", () => pass(300_001)],
  ] as const)("taking back a yes that is already %s says both: what became of it, and that this did not go through", async (state, change) => {
    await open();
    await tap("allow");
    pass(5_000);
    change();
    await tap("revoke");
    expect(screen.texts()).toEqual(expect.arrayContaining([t(`memoryAsk.${state}`), t("memoryAsk.failed")]));
    expect(native.said.at(-1)).toBe(`A fact. ${t(`memoryAsk.${state}`)} ${t("memoryAsk.failed")}`);
  });

  it("an open yes stays on the page while a look at it is lost", async () => {
    await open();
    await tap("allow");
    server.next.push({ when: consent, as: "down" });
    await poll();
    expect(screen.texts().some(text => text.startsWith("Allowed until"))).toBe(true);
    expect(screen.texts()).toContain(t("memoryAsk.failed"));
  });

  it("a yes whose answer and next look were both lost is seen at the next poll", async () => {
    await open();
    server.next.push({ when: answering, as: "lost" }, { when: consent, as: "down" });
    await tap("allow");
    expect(screen.button(named("allow"))).toBeTruthy();
    await poll();
    expect(screen.button(named("revoke"))).toBeTruthy();
    expect(screen.texts()).not.toContain(t("memoryAsk.failed"));
  });

  it("each question has its own answer", async () => {
    server.asks = [FACT, EVENT];
    await open();
    await tap("allow", EVENT);
    expect([server.state(FACT).state, server.state(EVENT).state]).toEqual(["NONE", "ACCEPT"]);
    expect(screen.button(named("allow", FACT))).toBeTruthy();
    expect(screen.button(named("revoke", EVENT))).toBeTruthy();
  });

  it("an answer may still arrive after the screen was left, and another sign-in sends nothing", async () => {
    await open();
    const button = screen.button(named("allow"))!;
    useAppStore.getState().setAuth("session-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    button.props.onPress();
    await new Promise(done => setTimeout(done, 10));
    expect(server.answers()).toEqual([]);
  });
});

describe("no button moves by itself under the finger", () => {
  it("the section is the last thing on the page and comes in one piece", async () => {
    server.asks = [FACT, EVENT];
    server.next.push({ when: (_p, body) => body?.type === "EPISODIC", as: "late" });
    await open();
    expect(section()).toBeUndefined();
    server.release.forEach(done => done());
    await screen.settle();
    expect(section()).toBeTruthy();
    const content = screen.all().find(n => n.type === "ScrollView")!.children as any[];
    expect(content.at(-1).props.testID).toBe("run-memory-ask");
    expect(content.at(-2).props.testID).toBe("report");
  });

  it("keeps its height when the run ends, and says that nothing is left to ask", async () => {
    await open();
    layout(section(), 900, 260);
    expect(section()!.props.style.minHeight).toBe(260);
    server.run = { ...server.run, status: "COMPLETED" };
    await readRun();
    expect(screen.texts()).toContain(t("memoryAsk.over"));
    expect(screen.button(named("allow"))).toBeUndefined();
    expect(screen.all().find(n => n.props.accessibilityElementsHidden)).toBeTruthy(); // the line at the top is gone
    layout(section(), 900, 120);
    expect(section()!.props.style.minHeight).toBe(260);
  });

  it("holds a tap while the section or a question in it has just moved", async () => {
    await open();
    layout(section(), 900, 260);
    await tap("allow");
    pass(800);
    layout(screen.all().find(n => n.props.onLayout && !n.props.testID), 60, 90);
    await tap("allow");
    expect(server.answers()).toEqual([]);
    pass(800);
    await tap("allow");
    expect(server.answers()).toEqual(["ACCEPT"]);
  });

  it("holds a tap when the questions have just become others", async () => {
    await open();
    server.asks = [HANDOFF];
    server.run = { ...server.run, status: "FAILED" };
    await readRun();
    expect(screen.button(named("allow"))).toBeUndefined();
    await tap("allow", HANDOFF);
    expect(server.answers()).toEqual([]);
    pass(800);
    await tap("allow", HANDOFF);
    expect(server.answers()).toEqual(["ACCEPT"]);
  });

  it("the line at the top has its place before anything is asked, and goes to the question", async () => {
    server.next.push({ when: path => path.startsWith("/memory/options"), as: "late" });
    await open();
    const line = () => screen.all().find(n => n.type === "Pressable" && n.props.accessibilityElementsHidden !== undefined)!;
    expect(line().props).toMatchObject({ disabled: true, accessible: false, accessibilityElementsHidden: true, style: { opacity: 0, minHeight: 48 } });
    server.release.forEach(done => done());
    await screen.settle();
    layout(section(), 900, 260);
    expect(line().props).toMatchObject({ disabled: false, accessible: true, accessibilityElementsHidden: false, style: { opacity: 1, minHeight: 48 } });
    const scrollTo = vi.fn();
    screen.all().find(n => n.type === "ScrollView")!.props.ref.current = { scrollTo };
    line().props.onPress();
    expect(scrollTo).toHaveBeenCalledWith({ y: 900 });
  });
});

describe("looking again", () => {
  it("a lost look for the questions is repeated, and the questions come then", async () => {
    server.next.push({ when: path => path.startsWith("/memory/options"), as: "down" });
    await open();
    expect(section()).toBeUndefined();
    await poll();
    expect(section()).toBeTruthy();
  });
  it("a token that could not be renewed at once does not end the questions", async () => {
    server.next.push({ when: path => path.startsWith("/memory/options"), as: 401 });
    await open();
    expect(section()).toBeUndefined();
    await poll();
    expect(section()).toBeTruthy();
  });
  it("reads only what may have changed: an open yes at every look, the rest after a minute", async () => {
    server.asks = [FACT, EVENT];
    await open();
    await tap("allow");
    const before = server.looks();
    await poll();
    expect(server.looks() - before).toBe(1);
    pass(60_000);
    await poll();
    expect(server.looks() - before).toBe(3);
  });
  it("nothing is sent after the screen was left", async () => {
    await open();
    const { load } = native.polls.get(15_000)!;
    screen.unmount();
    const before = server.sent.length;
    pass(60_000);
    await load();
    expect(server.sent).toHaveLength(before);
  });
  it("is not held back while new AI requests are blocked", async () => {
    await open();
    useAppStore.setState({ offlineMode: true } as never);
    try { await tap("allow"); } finally { useAppStore.setState({ offlineMode: false } as never); }
    expect(server.answers()).toEqual(["ACCEPT"]);
  });
});

it("every language has its own words", () => {
  const keys = ["title", "help", "refused", "allow", "revoke", "until", "used", "expired", "failed", "over", ...ASKS.map(name => `what.${name}`)].map(key => `memoryAsk.${key}`);
  setLocale("en", { persist: false });
  const english = keys.map(key => t(key, { time: "14:05" }));
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    expect(getLocale()).toBe(locale);
    const words = keys.map(key => t(key, { time: "14:05" }));
    expect(new Set(words).size, locale).toBe(keys.length);
    expect(words[5], locale).toContain("14:05");
    words.forEach((word, i) => { expect(word).not.toBe(keys[i]); if (locale !== "en") expect(word, `${locale} ${keys[i]}`).not.toBe(english[i]); });
  }
});

it("without the switch of the build nothing is drawn and nothing is sent", async () => {
  vi.resetModules();
  vi.stubEnv("EXPO_PUBLIC_MEMORY_ASK", "0");
  try {
    const store = (await import("./store")).useAppStore;
    await store.persist.rehydrate();
    store.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
    const Closed = (await import("../app/runs/[id]")).default;
    screen = mountScreen(() => createElement(Closed));
    await screen.settle();
    expect(screen.all().some(n => n.props.testID === "report")).toBe(true);
    expect(screen.texts()).not.toContain(t("memoryAsk.title"));
    expect(server.sent).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

it("what was there before is on the page to read and is not said aloud", async () => {
  server.put(FACT, "USED");
  await open();
  expect(screen.texts()).toContain(t("memoryAsk.used"));
  expect(native.said).toEqual([t("memoryAsk.title")]);
});

it("an answer that is not the one that was given counts as not gone through", async () => {
  const answer = (state: string) => ({ version: "memory-capture.v1", revision: state === "NONE" ? null : randomUUID(), state, expiresAtMs: 0 });
  const asks = new MemoryAsk({ options: async () => ({ version: "memory-options.v1", companyId: "c", capture: true, asks: [FACT] }),
    consent: async body => answer(body.action === "STATUS" ? "NONE" : "REJECT") }, "run-1", () => {});
  asks.update({ id: "run-1", companyId: "c", status: "RUNNING" });
  await new Promise(done => setTimeout(done, 5));
  pass(1_000);
  await asks.press("store_memory_SEMANTIC");
  expect(asks.questions[0]).toMatchObject({ seen: { state: "NONE" }, failed: "NONE null", busy: false });
});

it("only a call that did not go through can have been refused", () => {
  const run = (status: string, toolName = "store_memory") => runMemoryState({ steps: [{ toolCalls: [{ id: "c", toolName, status, error: "Memory capture requires current consent" }] }] }).refused;
  expect([run("FAILED"), run("COMPLETED"), run("FAILED", "web_search")]).toEqual([true, false, false]);
});

it("a run of another screen closes the questions", () => {
  const port = { options: vi.fn(async () => ({})), consent: vi.fn(async () => ({})) };
  const asks = new MemoryAsk(port, "run-1", () => {});
  asks.update({ id: "run-2", companyId: "company-1", status: "RUNNING" });
  expect(port.options).not.toHaveBeenCalled();
});
