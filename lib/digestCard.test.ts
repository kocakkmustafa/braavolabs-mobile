import { afterEach, beforeEach, expect, it, vi } from "vitest";

// SOH-09: from the "digest skipped" push to the saved setting, with the real route builder, card, rules and
// api client. The server is once the app's own mock mode and once a stand-in that answers like the platform.
type Effect = { deps?: unknown[]; stop?: void | (() => void) };
const react = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, run: [] as (() => void)[] }));
vi.mock("react", async original => {
  const slot = <T,>(make: () => T): [T, number] => { const i = react.at++; if (!(i in react.slots)) react.slots[i] = make(); return [react.slots[i] as T, i]; };
  return {
    ...(await original<object>()),
    useCallback: (fn: unknown) => fn,
    useRef: (value: unknown) => slot(() => ({ current: value }))[0],
    useState: (value: unknown) => {
      const [current, i] = slot(() => (typeof value === "function" ? value() : value));
      return [current, (next: unknown) => { react.slots[i] = next; }];
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const [effect] = slot<Effect>(() => ({}));
      if (effect.deps && deps && deps.every((d, i) => Object.is(d, effect.deps![i]))) return;
      react.run.push(() => { if (effect.stop) effect.stop(); effect.deps = deps; effect.stop = fn(); });
    },
  };
});
vi.mock("react-native", () => ({ Platform: { OS: "android" }, Text: "Text", TextInput: "TextInput", View: "View" }));
vi.mock("expo-notifications", () => ({ setNotificationHandler: vi.fn(), AndroidImportance: {} }));
vi.mock("expo-device", () => ({}));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("./iosPairing", () => ({}));
vi.mock("./observability", () => ({ captureException: vi.fn() }));
vi.mock("./i18n", () => {
  const t = (key: string, vars?: Record<string, unknown>) => key + (vars ? `(${Object.values(vars).join()})` : "");
  return { t, useT: () => t, getLocale: () => "en" };
});
vi.mock("./format", () => ({ currency: (n: number) => `$${n}` }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { glassBorder: "transparent", outline: "#5C5955" } }) }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("../components/GlassCard", () => ({ GlassCard: "GlassCard" }));
vi.mock("../components/Toggle", () => ({ Toggle: "Toggle" }));

type Node = { type: string; props: Record<string, never> & { children?: unknown } };
const nodes = (value: unknown): Node[] => Array.isArray(value) ? value.flatMap(nodes)
  : value && typeof value === "object" && "props" in value ? [value as Node, ...nodes((value as Node).props.children)] : [];
type Pipeline = import("./api").Pipeline;

async function open(id: string) {
  const { api } = await import("./api");
  const { DigestCard } = await import("../components/DigestCard");
  let pipeline: Pipeline, readStartedAt = 0;
  const read = async () => { const at = performance.now(); pipeline = await api.getPipeline("token", id); readStartedAt = at; };
  await read();
  const render = () => {
    for (;;) {
      react.at = 0; react.run = [];
      const tree = DigestCard({ pipeline, token: "token", readStartedAt });
      if (react.run.length === 0) return nodes(tree);
      react.run.forEach(run => run());
    }
  };
  const find = (type: string) => render().find(n => n.type === type)?.props as Record<string, (...a: unknown[]) => unknown> | undefined;
  return {
    find, refresh: read, api,
    texts: () => render().filter(n => n.type === "Text").map(n => n.props.children as unknown).filter(Boolean),
    ready: () => vi.waitFor(() => expect(find("Toggle")).toBeDefined(), 5000),
    adoptOld: (old: Pipeline, at: number) => { pipeline = old; readStartedAt = at; },
  };
}

beforeEach(() => { vi.resetModules(); react.slots = []; });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("mock mode: the skip push opens the pipeline, the setting is saved, read back and switched off again", async () => {
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  const { resolveNotificationRoute } = await import("./notifications");
  const route = resolveNotificationRoute({ kind: "company", id: "mock-company-1", pipelineId: "mock-digest" })!;
  expect(route).toBe("/workflows/mock-digest");
  const card = await open(route.split("/").at(-1)!);
  expect(card.texts()).toContain("digest.stateOff");
  await card.ready();
  card.find("Toggle")!.onValueChange(true);
  card.find("TextInput")!.onChangeText("12.50");
  await card.find("Button")!.onPress();
  expect(card.texts()).toEqual(expect.arrayContaining(["digest.stateOnLimit($12.5)", "digest.saved(digest.stateOnLimit($12.5))"]));
  await card.refresh();
  expect(card.texts()).toContain("digest.stateOnLimit($12.5)");
  card.find("Toggle")!.onValueChange(false);
  await card.find("Button")!.onPress();
  expect(card.texts()).toContain("digest.saved(digest.stateOff)");
});

it("mock mode refuses like the server and lists no sample pipeline", async () => {
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  const { api, apiFetch } = await import("./api");
  const set = (id: string, body: unknown) => api.setPipelineDigest("token", id, body as never);
  await expect(api.probePipelineDigest("token", "mock-digest")).rejects.toMatchObject({ status: 400, message: "Validation error" });
  for (const body of [{ enabled: true, maxCostUsd: -1 }, { enabled: true, maxCostUsd: 1.234 }, { enabled: true, maxCostUsd: 1_000_001 },
    { enabled: true, maxCostUsd: "5" }, { enabled: false, maxCostUsd: 5 }, { enabled: true, maxCostUsd: null, other: 1 }])
    await expect(set("mock-digest", body)).rejects.toMatchObject({ status: 400 });
  await expect(set("nope", { enabled: true, maxCostUsd: null })).rejects.toMatchObject({ status: 404, message: "Pipeline not found" });
  expect((await api.getPipeline("token", "mock-digest")).config).toEqual({});
  expect(await apiFetch("/pipelines", { token: "token" })).toEqual([]);
});

function platform(role: string, hasRoute: boolean, first: (Response | Error)[] = []) {
  let config: Record<string, unknown> = {};
  const patches: string[] = [];
  vi.stubEnv("EXPO_PUBLIC_MOCK", "0");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    if (path === "/users/me") return Response.json({ id: "u", role });
    if (path === "/pipelines/p1") return Response.json({ id: "p1", trigger: "SCHEDULED", config });
    const early = first.shift();
    if (early) { patches.push("unclear"); if (early instanceof Error) throw early; return early; }
    if (path !== "/pipelines/p1/digest" || !hasRoute) { patches.push("404"); return Response.json({ error: "Not found" }, { status: 404 }); }
    const body = JSON.parse(String(init.body));
    patches.push(String(init.body));
    if (typeof body.enabled !== "boolean") return Response.json({ error: "Validation error" }, { status: 400 });
    config = body.enabled ? { digest: body.maxCostUsd === null ? true : { maxCostUsd: body.maxCostUsd } } : {};
    return Response.json({ id: "p1", digest: { enabled: body.enabled, maxCostUsd: body.maxCostUsd } });
  }));
  return { patches };
}

it("an older server without the route: no control is ever offered and the card goes away", async () => {
  const { patches } = platform("OWNER", false);
  const card = await open("p1");
  const offered: boolean[] = [];
  await vi.waitFor(() => { offered.push(!!card.find("Button")); expect(card.texts()).toEqual([]); });
  expect(offered.some(Boolean)).toBe(false);
  expect(patches).toEqual(["404"]);
});

it.each([
  ["no answer", () => new TypeError("Network request failed")],
  ["500", () => Response.json({ error: "Internal" }, { status: 500 })],
  ["429", () => Response.json({ error: "Too many" }, { status: 429 })],
  ["401", () => Response.json({ error: "Unauthorized" }, { status: 401 })],
  ["403", () => Response.json({ error: "Forbidden" }, { status: 403 })],
  ["a 400 that is not the route's", () => Response.json({ error: "Bad request" }, { status: 400 })],
  ["a success the route never gives", () => Response.json({})],
])("an unclear answer (%s) is not remembered: a retry and a new read ask again", async (_name, answer) => {
  const { patches } = platform("OWNER", true, [answer(), answer(), answer()]);
  let card = await open("p1");
  const unclear = () => vi.waitFor(() => expect(card.texts()).toContain("loadState.failedTitle"));
  await unclear();
  expect(card.find("Toggle")).toBeUndefined();
  expect(card.texts()).toContain("digest.stateOff");
  react.slots = [];
  card = await open("p1"); // a second card in the same app run
  await unclear();
  expect(patches).toEqual(["unclear", "unclear"]);
  card.find("Button")!.onPress();
  expect(card.texts()).not.toContain("loadState.failedTitle");
  await unclear();
  await card.refresh();
  await card.ready();
  expect(card.texts()).not.toContain("loadState.failedTitle");
  expect(patches).toEqual(["unclear", "unclear", "unclear", "{}"]);
});

it("after an unclear answer an older server still hides the card", async () => {
  platform("OWNER", false, [new TypeError("Network request failed")]);
  const card = await open("p1");
  await vi.waitFor(() => expect(card.texts()).toContain("loadState.failedTitle"));
  card.find("Button")!.onPress();
  await vi.waitFor(() => expect(card.texts()).toEqual([]));
});

it("the card comes back when a later read finds the route", async () => {
  platform("OWNER", true, [Response.json({ error: "Not found" }, { status: 404 })]);
  const card = await open("p1");
  await vi.waitFor(() => expect(card.texts()).toEqual([]));
  await card.refresh();
  await card.ready();
});

it("a stored limit stands under a visible name, in a field with a visible edge", async () => {
  platform("OWNER", true);
  const card = await open("p1");
  await card.ready();
  expect(card.texts()).not.toContain("digest.limitLabel");
  await card.api.setPipelineDigest("token", "p1", { enabled: true, maxCostUsd: 2.5 });
  await card.refresh();
  expect(card.texts()).toContain("digest.limitLabel");
  expect(card.find("TextInput")).toMatchObject({ value: "2.5", accessibilityLabel: "digest.limitLabel", style: { borderColor: "#5C5955", borderWidth: 1 } });
});

it("asks for the route once, and never for someone who may not edit", async () => {
  const owner = platform("OWNER", true);
  await (await open("p1")).ready();
  react.slots = [];
  await (await open("p1")).ready();
  expect(owner.patches).toEqual(["{}"]);
  vi.resetModules(); react.slots = [];
  const member = platform("MEMBER", true);
  const card = await open("p1");
  await vi.waitFor(() => expect(card.texts()).toContain("digest.readOnly"));
  expect(member.patches).toEqual([]);
});

it.each([-3_600_000, 3_600_000])("the phone's clock jumps by %i ms during a save: an older read is refused, a new one is taken", async jump => {
  platform("ADMIN", true);
  const card = await open("p1");
  await card.ready();
  const old = await card.api.getPipeline("token", "p1");
  const before = performance.now();
  const now = Date.now;
  vi.spyOn(Date, "now").mockImplementation(() => now() + jump);
  card.find("Toggle")!.onValueChange(true);
  await card.find("Button")!.onPress();
  expect(card.texts()).toContain("digest.saved(digest.stateOnNoLimit)");
  card.adoptOld({ ...old, config: {} }, before);
  expect(card.texts()).toContain("digest.stateOnNoLimit");
  await card.api.setPipelineDigest("token", "p1", { enabled: true, maxCostUsd: 3 });
  await card.refresh();
  expect(card.texts()).toContain("digest.stateOnLimit($3)");
});
