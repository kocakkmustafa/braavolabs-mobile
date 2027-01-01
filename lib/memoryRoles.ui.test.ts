import { createElement, useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The real memory section of a company with the real api client, store, texts and questions. The server is synthetic and keeps
// the rules of the real one (modules/memory/options.ts and role-limit.ts there). Not a device test.
const native = vi.hoisted(() => ({ said: [] as string[], focused: true, state: "active", app: new Set<(state: string) => void>() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AccessibilityInfo: { announceForAccessibility: (text: string) => native.said.push(text) },
  AppState: { get currentState() { return native.state; }, addEventListener: (_: string, fn: (state: string) => void) => { native.app.add(fn); return { remove: () => native.app.delete(fn) }; } },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => native.focused, addListener: () => () => {} };
  return { useNavigation: () => navigation, useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("../components/Icon", () => ({ Icon: "Icon" }));
vi.mock("./memoryConsent", async load => ({ ...await load<object>(), MEMORY_CONSENT_PREVIEW: true }));
vi.mock("./memoryRoles", async load => ({ ...await load<object>(), MEMORY_ROLES: true }));

import { EntryRoles } from "../components/EntryRoles";
import { MemoryApiPanel } from "../components/MemoryApiPanel";
import { openMemoryApi } from "./memoryApi";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { getAuthSessionSnapshot, useAppStore } from "./store";

const STAMP = "2026-12-31T08:00:00.000Z", NOW = Date.parse(STAMP) + 60_000;
const TITLE = "Which agents can use this entry?";
type Held = { company: string; status: "APPROVED" | "CANDIDATE"; content: string; roles: string[] | null };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });

class Server {
  role = "ADMIN";
  membership = "OWNER";
  /** What stands in the answer to GET /memory/options; a number is a refusal. */
  options: object | number = {};
  companyRoles = ["analyst", "writer"];
  entries: Record<string, Held> = {
    saved: { company: "c1", status: "APPROVED", content: "Invoices go out on Friday", roles: null },
    waiting: { company: "c1", status: "CANDIDATE", content: "The office is closed on Monday", roles: null },
    foreign: { company: "c2", status: "APPROVED", content: "Entry of another company", roles: ["spy"] },
  };
  sent: { path: string; body?: any }[] = [];
  /** One answer to the next request that fits; "lost": it is done, and nobody hears of it. */
  next: { when: (path: string, body?: any) => boolean; as: number | "down" | "lost" | "late"; then?: () => void }[] = [];
  release: (() => void)[] = [];

  private answer(path: string, body?: any): [unknown, number] {
    const none: [unknown, number] = [{ error: "Memory unavailable" }, 404];
    if (path === "/users/me") return [{ id: "A", tenant: { id: "tenant-A" }, role: this.role }, 200];
    if (path === "/companies/c1/members") return [{ members: [{ userId: "A", role: this.membership }] }, 200];
    const entry = (id: string, held: Held) => ({ id, type: "SEMANTIC", content: held.content, updatedAt: STAMP });
    if (path === "/memory/options?companyId=c1") return typeof this.options === "number" ? [{ error: "Not found" }, this.options]
      : [{ version: "memory-options.v1", companyId: "c1", read: true, review: true, edit: false, capture: false, recovery: false, roles: true, asks: [], ...this.options }, 200];
    const mine = Object.entries(this.entries).filter(([, held]) => held.company === "c1");
    if (path === "/memory?companyId=c1&status=APPROVED") return [mine.filter(([, held]) => held.status === "APPROVED").map(([id, held]) => entry(id, held)), 200];
    if (path === "/memory/candidates/pending?companyId=c1") return [{ version: "memory-candidates.v1", nextCursor: null,
      items: mine.filter(([, held]) => held.status === "CANDIDATE").map(([id]) => ({ id })) }, 200];
    const [, id, rest] = /^\/memory\/([a-z]+)(.*)$/.exec(path) ?? [];
    const held = mine.find(([one]) => one === id)?.[1];
    if (!id || !held) return none;
    if (rest === "?companyId=c1") return [entry(id, held), 200];
    if (rest === "/roles?companyId=c1") return [{ version: "memory-roles.v1", id, roles: held.roles, companyRoles: this.companyRoles }, 200];
    if (rest === "/roles") {
      if (Object.keys(body).sort().join() !== "companyId,confirmed,from,to,version" || body.version !== "memory-roles.v1" || body.companyId !== "c1" || body.confirmed !== true) return [{ error: "Invalid" }, 400];
      if (JSON.stringify(body.from) !== JSON.stringify(held.roles)) return [{ error: "Roles changed" }, 409];
      held.roles = body.to;
      return [{ version: "memory-roles.v1", id, roles: body.to }, 200];
    }
    if (rest !== "/consent") return none;
    const proof = { version: "memory-consent.v1", review: "a".repeat(64), expiresAtMs: NOW + 300_000 };
    if (body.action === "PREVIEW") return [{ ...proof, serverNowMs: NOW, item: { ...entry(id, held), companyId: "c1", confidence: 0.5 } }, 200];
    this.decided.push([id, body.action, held.roles]);
    held.status = "APPROVED";
    return [{ version: proof.version, id, status: body.action === "APPROVE" ? "APPROVED" : "DEPRECATED" }, 200];
  }
  /** Each decision, and for whom the entry was at that moment. */
  decided: [string, string, string[] | null][] = [];
  fetch = vi.fn(async (url: string, init?: { body?: string }) => {
    const path = String(url).replace(/^.*\/api\/v1/, ""), body = init?.body ? JSON.parse(init.body) : undefined;
    this.sent.push({ path, body });
    const found = this.next.findIndex(one => one.when(path, body));
    const { as, then } = found < 0 ? {} : this.next.splice(found, 1)[0]!;
    if (as === "down") throw new TypeError("synthetic disconnect");
    if (typeof as === "number") return reply({ error: "refused" }, as);
    const [answer, status] = this.answer(path, body);
    then?.();
    if (as === "lost") throw new TypeError("synthetic disconnect");
    if (as === "late") await new Promise<void>(done => this.release.push(done));
    return reply(structuredClone(answer), status);
  });
  changes = () => this.sent.filter(({ path, body }) => path.endsWith("/roles") && body).map(({ body }) => [body.from, body.to]);
  asked = (part: string) => this.sent.filter(({ path }) => path.includes(part)).length;
}
let server: Server;
let screen: ReturnType<typeof mountScreen>;
let skipped = 0;
const pass = (ms: number) => { skipped += ms; };
const changing = (path: string, body?: any) => path.endsWith("/roles") && !!body;
const looking = (path: string) => path.includes("/roles?");

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  Object.assign(native, { focused: true, state: "active" });
  native.said.length = 0;
  skipped = 0;
  const now = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => now() + skipped);
  server = new Server();
  vi.stubGlobal("fetch", server.fetch);
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const open = async () => { screen = mountScreen(() => createElement(MemoryApiPanel, { companyId: "c1", companyName: "Acme" })); await screen.settle(); };
const tap = async (label: string) => { screen.press(label); await screen.settle(); };
const section = () => screen.all().find(n => n.props.testID === "entry-roles");
const text = (n: any): string => typeof n === "string" ? n : n.children.map(text).join("");
/** The words on the screen, without the signs that only hold the direction. */
const shows = (part: string) => screen.texts().join("\n").replace(/[\u200e\u200f\u2066-\u2069]/g, "").includes(part);
const picks = () => screen.all().filter(n => ["radio", "checkbox"].includes(n.props.accessibilityRole) && n.props.accessibilityLabel)
  .map(n => `${n.props.accessibilityLabel}${n.props.accessibilityState.checked ? " *" : ""}`);
const change = `Change: ${TITLE}`, cancel = `Cancel: ${TITLE}`, save = "Save this choice";
const openSaved = async () => { await open(); await tap("Saved memories"); await tap(screenRow()); };
const screenRow = () => text(screen.all().find(n => n.type === "Pressable" && text(n).startsWith("Invoices"))!);
const openWaiting = async () => { await open(); await tap("Pending memory candidates"); await tap("waiting"); };
const yes = "Confirm this choice? · Allow use in replies", no = "Confirm this choice? · Do not allow use";
const choice = (part: string) => screen.all().find(n => n.props.accessibilityRole === "radio" && !n.props.accessibilityLabel && text(n).includes(part))!;
const choose = (part: string) => { choice(part).props.onPress(); screen.all(); };

it("an owner sees for whom a saved entry is, chooses roles and hears that it is kept", async () => {
  await openSaved();
  expect(shows("Every agent role")).toBe(true);
  await tap(change);
  expect(picks()).toEqual(["Every agent role *", "Only the roles I choose"]);
  expect(screen.button(save)!.props.disabled).toBe(true);
  await tap("Only the roles I choose");
  expect(picks()).toEqual(["Every agent role", "Only the roles I choose *", "analyst", "writer"]);
  expect(shows("No agent gets this entry.")).toBe(true);
  await tap("writer");
  await tap("analyst");
  await tap("writer");
  expect(shows("No agent gets this entry.")).toBe(false);
  expect(server.changes()).toEqual([]);
  await tap(save);
  expect(server.changes()).toEqual([[null, ["analyst"]]]);
  expect(shows("Only: analyst")).toBe(true);
  expect(shows(t("memory.rolesSaved"))).toBe(true);
  expect(native.said).toEqual([t("memory.rolesSaved")]);
  await tap(change);
  await tap("writer");
  await tap(save);
  expect(shows("Only: analyst · writer")).toBe(true);
  // The order of the taps is no change.
  await tap(change);
  await tap("analyst");
  await tap("analyst");
  expect(screen.button(save)!.props.disabled).toBe(true);
  await tap(cancel);
  expect(server.changes()).toHaveLength(2);
  expect(server.entries.saved!.roles).toEqual(["analyst", "writer"]);
});

it("names a role that nobody has now, keeps it, and draws a sign in it that turns the text", async () => {
  server.entries.saved!.roles = ["old\u202ekeeper", "writer"];
  await openSaved();
  expect(shows("old[U+202E]keeper · writer")).toBe(true);
  await tap(change);
  const names = picks();
  expect(names.slice(0, 4)).toEqual(["Every agent role", "Only the roles I choose *", "analyst", "writer *"]);
  expect(names[4]).toMatch(/^old .+ keeper \(no agent has this role now\) \*$/);
  expect(names.join()).not.toContain("\u202e");
  await tap("analyst");
  await tap(save);
  expect(server.entries.saved!.roles).toEqual(["analyst", "old\u202ekeeper", "writer"]);
});

it.each<[string, (s: Server) => void, boolean]>([
  ["an older server without the page of options", s => { s.options = 404; }, true],
  ["an older server that does not name it", s => { s.options = { roles: undefined }; }, true],
  ["a server with its switch off", s => { s.options = { roles: false }; }, true],
  ["an answer about another company", s => { s.options = { companyId: "c2" }; }, true],
  ["a server that does not answer", s => { s.next.push({ when: path => path.includes("/options"), as: "down" }); }, true],
  ["a member of the company", s => { s.membership = "MEMBER"; }, false],
  ["an owner of the company without a right in the team", s => { s.role = "MEMBER"; }, false],
])("offers nothing new to %s", async (_, prepare, asks) => {
  prepare(server);
  await openSaved();
  expect(shows("Invoices go out on Friday")).toBe(true);
  expect(section()).toBeUndefined();
  expect(shows(TITLE)).toBe(false);
  expect([server.asked("/options"), server.asked("/roles")]).toEqual([asks ? 1 : 0, 0]);
});

it.each([401, 403])("opens no memory at all when the question what may be offered is refused (%s)", async status => {
  server.options = status;
  await expect(openMemoryApi({ companyId: "c1", session: getAuthSessionSnapshot, lifetime: new AbortController().signal })).rejects.toThrow();
  await open();
  expect(screen.all()).toEqual([]);
});

it("never lists an entry of another company, and asks for none", async () => {
  const api = await openMemoryApi({ companyId: "c1", session: getAuthSessionSnapshot, lifetime: new AbortController().signal });
  const { signal } = new AbortController(), port = api.source.roles!;
  const before = server.sent.length;
  expect(() => port.read("saved", { companyId: "c2" }, signal)).toThrow();
  expect(() => port.change("saved", { version: "memory-roles.v1", companyId: "c2", confirmed: true, from: null, to: [] }, signal)).toThrow();
  expect(() => port.read("../users", { companyId: "c1" }, signal)).toThrow();
  expect(() => port.change("saved", { version: "v0", companyId: "c1", confirmed: true, from: null, to: [] } as never, signal)).toThrow();
  expect(() => port.change("saved", { version: "memory-roles.v1", companyId: "c1", from: null, to: [] } as never, signal)).toThrow();
  expect(server.sent).toHaveLength(before);
  await expect(port.read("foreign", { companyId: "c1" }, signal)).rejects.toThrow();
  expect(api.source.signal.aborted).toBe(true);
  await openSaved();
  expect(shows("another company")).toBe(false);
  // The server answers about another entry than the one that stands there.
  screen.unmount();
  const fetch = server.fetch.getMockImplementation()!;
  server.fetch.mockImplementation(async (url, init) => String(url).includes("/roles?") ? reply({ version: "memory-roles.v1", id: "foreign", roles: ["spy"], companyRoles: ["spy"] }) : fetch(url, init));
  await openSaved();
  expect([shows("spy"), shows("Something went wrong"), !!screen.button(change)]).toEqual([false, true, false]);
});

it.each([
  ["somebody else was faster", "late" as const, ["writer"], "memory.rolesChanged", "Only: writer"],
  ["the server fails", 500, null, "memoryAsk.failed", "Every agent role"],
])("says that %s and shows what stands there", async (_, as, held, said, now) => {
  await openSaved();
  await tap(change);
  await tap("Only the roles I choose");
  await tap("analyst");
  if (held) server.entries.saved!.roles = held; else server.next.push({ when: changing, as: as as number });
  await tap(save);
  expect([shows(t(said)), shows(now)]).toEqual([true, true]);
  expect(native.said).toEqual([t(said)]);
  expect(server.entries.saved!.roles).toEqual(held);
});

it("knows a choice whose answer was lost, and offers another look when that fails too", async () => {
  await openSaved();
  await tap(change);
  await tap("Only the roles I choose");
  server.next.push({ when: changing, as: "lost" }, { when: looking, as: "down" });
  await tap(save);
  expect(native.said).toEqual(["Something went wrong"]);
  await tap(`Retry: ${TITLE}`);
  expect(shows("No agent gets this entry.")).toBe(true);
  expect(server.changes()).toHaveLength(1);
});

it("closes the whole memory when the right is gone", async () => {
  await openSaved();
  await tap(change);
  await tap("Only the roles I choose");
  server.next.push({ when: changing, as: 403 });
  await tap(save);
  expect(screen.all()).toEqual([]);
});

it("a waiting entry takes no yes while the choice of its roles is open, and a no at any time", async () => {
  await openWaiting();
  pass(1_000);
  await tap(change);
  choose("Allow use in replies");
  expect(shows(t("memory.rolesFirst"))).toBe(true);
  expect(screen.button(yes)!.props.disabled).toBe(true);
  await tap("Only the roles I choose");
  await tap("writer");
  server.next.push({ when: looking, as: "down" });
  await tap(save);
  pass(1_000);
  // Sent, but nobody knows yet whether it is kept.
  expect([shows("Something went wrong"), screen.button(yes)!.props.disabled]).toEqual([true, true]);
  choose("Do not allow use");
  expect(screen.button(no)!.props.disabled).toBeFalsy();
  choose("Allow use in replies");
  await tap(`Retry: ${TITLE}`);
  expect(shows(t("memory.rolesFirst"))).toBe(false);
  expect(screen.button(yes)!.props.disabled).toBeFalsy();
  // The page has just moved: this tap was meant for what stood there.
  await tap(yes);
  expect(server.decided).toEqual([]);
  pass(1_000);
  await tap(yes);
  expect(server.decided).toEqual([["waiting", "APPROVE", ["writer"]]]);
});

it("a yes pressed in the same moment in which the choice was opened is none", async () => {
  await openWaiting();
  pass(1_000);
  choose("Allow use in replies");
  const press = screen.button(yes)!.props.onPress, opened = screen.button(change)!.props.onPress;
  opened();
  pass(1_000);
  press();
  await screen.settle();
  expect(server.decided).toEqual([]);
  await tap(cancel);
  pass(1_000);
  await tap(yes);
  expect(server.decided).toEqual([["waiting", "APPROVE", null]]);
});

it("a no is taken while the choice is open", async () => {
  await openWaiting();
  await tap(change);
  pass(1_000);
  choose("Do not allow use");
  await tap(no);
  expect(server.decided).toEqual([["waiting", "REJECT", null]]);
});

it("roles that cannot be read hold up nobody who has chosen nothing", async () => {
  server.next.push({ when: looking, as: "down" });
  await openWaiting();
  pass(1_000);
  expect(shows("Something went wrong")).toBe(true);
  choose("Allow use in replies");
  await tap(yes);
  expect(server.decided).toEqual([["waiting", "APPROVE", null]]);
});

it.each<[string, () => void]>([
  ["the app goes to the back", () => { native.state = "background"; [...native.app].forEach(fn => fn("background")); }],
  ["somebody else signs in", () => useAppStore.getState().setAuth("session-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" })],
])("shows nothing of a late answer after %s", async (_, leave) => {
  await openSaved();
  await tap(change);
  await tap("Only the roles I choose");
  server.next.push({ when: changing, as: "late" });
  await tap(save);
  const looks = server.asked("/roles?");
  leave();
  await screen.settle();
  server.release.forEach(done => done());
  await screen.settle();
  expect(shows("Invoices")).toBe(false);
  expect(section()).toBeUndefined();
  expect(native.said).toEqual([]);
  expect(server.asked("/roles?")).toBe(looks);
});

it("takes no tap when the page is behind, the app is not in front or the sign-in is another one, and ends with the page", async () => {
  const { source } = await openMemoryApi({ companyId: "c1", session: getAuthSessionSnapshot, lifetime: new AbortController().signal });
  const read = vi.fn(source.roles!.read), seen = vi.fn(), port = { ...source.roles!, read };
  screen = mountScreen(() => createElement(EntryRoles, { source, port, id: "saved", onView: seen }));
  await screen.settle();
  const shown = seen.mock.calls.length;
  for (const [away, back] of [[{ focused: false }, { focused: true }], [{ state: "inactive" }, { state: "active" }]]) {
    Object.assign(native, away);
    await tap(change);
    Object.assign(native, back);
  }
  const { token } = useAppStore.getState();
  useAppStore.setState({ token: null });
  await tap(change);
  useAppStore.setState({ token });
  expect([picks(), seen.mock.calls.length]).toEqual([[], shown]);
  await tap(change);
  expect(picks()).toHaveLength(2);
  expect(seen).toHaveBeenLastCalledWith(true);
  screen.unmount();
  expect(read.mock.calls[0]![2].aborted).toBe(true);
});

it("has its words in every language", () => {
  const keys = ["Title", "Help", "All", "Only", "Some", "None", "Gone", "Change", "Save", "Saved", "Changed", "First"].map(key => `memory.roles${key}`);
  const english = keys.map(key => t(key));
  expect(new Set(english).size).toBe(keys.length);
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    const words = keys.map(key => t(key));
    if (locale !== "en") words.forEach((word, n) => expect([locale, keys[n], word]).not.toEqual([locale, keys[n], english[n]]));
    expect(t("memory.rolesSome", { roles: "writer" })).toContain("writer");
  }
});
