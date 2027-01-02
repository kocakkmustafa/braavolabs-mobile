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
/** Stands for one visit whose answer about the roles comes when the test says. */
const opened = vi.hoisted(() => ({ once: undefined as undefined | ((api: any) => any) }));
vi.mock("./memoryApi", async load => {
  const real = await load<typeof import("./memoryApi")>();
  return { ...real, openMemoryApi: async (options: Parameters<typeof real.openMemoryApi>[0]) => {
    const api = await real.openMemoryApi(options), change = opened.once;
    opened.once = undefined;
    return change ? change(api) : api;
  } };
});
vi.mock("./memoryEdit", async load => ({ ...await load<object>(), SAVED_MEMORY_EDIT: true }));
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
    if (rest === "/edit" && body) {
      if (body.action === "PROPOSE") this.entries.fix = { company: "c1", status: "CANDIDATE", content: body.content, roles: null };
      else this.corrected.push("UNDO");
      return [{ version: "memory-edit.v1", id, candidateId: "fix", status: body.action === "PROPOSE" ? "CANDIDATE" : "DEPRECATED" }, 200];
    }
    if (rest !== "/consent") return none;
    if (id === "fix") {
      const proof = { version: "memory-replacement.v1", review: "b".repeat(64), expiresAtMs: NOW + 300_000 };
      if (body.action === "PREVIEW") return [{ ...proof, serverNowMs: NOW, replaces: { id: "saved", updatedAt: STAMP }, item: { ...entry(id, held), companyId: "c1", confidence: 0.5 } }, 200];
      this.corrected.push(body.action);
      return [{ version: proof.version, id, status: body.action === "APPROVE" ? "APPROVED" : "DEPRECATED" }, 200];
    }
    const proof = { version: "memory-consent.v1", review: "a".repeat(64), expiresAtMs: NOW + 300_000 };
    if (body.action === "PREVIEW") return [{ ...proof, serverNowMs: NOW, item: { ...entry(id, held), companyId: "c1", confidence: 0.5 } }, 200];
    this.decided.push([id, body.action, held.roles]);
    held.status = "APPROVED";
    return [{ version: proof.version, id, status: body.action === "APPROVE" ? "APPROVED" : "DEPRECATED" }, 200];
  }
  /** Each decision about the correction of the saved entry. */
  corrected: string[] = [];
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

it.each([401, 403])("closes the whole memory when the question what may be offered is refused (%s)", async status => {
  server.options = status;
  const api = await openMemoryApi({ companyId: "c1", session: getAuthSessionSnapshot, lifetime: new AbortController().signal });
  expect(await api.roles).toBeUndefined();
  expect(api.source.signal.aborted).toBe(true);
  await open();
  expect(screen.all()).toEqual([]);
});

it("never lists an entry of another company, and asks for none", async () => {
  const api = await openMemoryApi({ companyId: "c1", session: getAuthSessionSnapshot, lifetime: new AbortController().signal });
  const { signal } = new AbortController(), port = (await api.roles)!;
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

/** Opens the waiting entry and gives back what ends the time of its review. */
const openTimed = async () => {
  const timers = vi.spyOn(globalThis, "setTimeout");
  await openWaiting();
  const call = timers.mock.calls.find(([, ms]) => typeof ms === "number" && ms > 200_000 && ms <= 300_000)!;
  timers.mockRestore();
  return async () => { pass(300_000); (call[0] as () => void)(); await screen.settle(); };
};
const ranOut = () => shows(t("memory.reviewRanOut"));

it("keeps an open choice of roles when the time of the review runs out, and takes no yes or no", async () => {
  const runOut = await openTimed();
  pass(1_000);
  await tap(change);
  await tap("Only the roles I choose");
  await tap("writer");
  choose("Allow use in replies");
  const press = screen.button(yes)!.props.onPress;
  await runOut();
  expect([ranOut(), picks().includes("writer *"), shows("The office is closed on Monday")]).toEqual([true, true, true]);
  expect([choice("Allow use in replies"), choice("Do not allow use"), screen.button(yes)]).toEqual([undefined, undefined, undefined]);
  press();
  await tap(save);
  expect(server.entries.waiting!.roles).toEqual(["writer"]);
  expect([ranOut(), server.decided]).toEqual([true, []]);
  await tap("Cancel");
  expect(section()).toBeUndefined();
  expect(shows(t("memory.candidates"))).toBe(true);
});

it("keeps the choice when the page is drawn after the time and before its timer", async () => {
  const runOut = await openTimed();
  await tap(change);
  await tap("Only the roles I choose");
  choose("Do not allow use");
  expect(screen.button(no)).toBeDefined();
  pass(300_000);
  await tap("writer");
  expect([ranOut(), picks().includes("writer *"), screen.button(no)]).toEqual([true, true, undefined]);
  await runOut();
  expect([ranOut(), picks().includes("writer *")]).toEqual([true, true]);
});

it("closes at the end of the time when no choice is open", async () => {
  const runOut = await openTimed();
  await runOut();
  expect([ranOut(), section(), shows("The office is closed on Monday")]).toEqual([false, undefined, false]);
});

it("closes at the end of the time while the server has not said yet whether roles can be chosen", async () => {
  server.next.push({ when: path => path.includes("/options"), as: "late" });
  const runOut = await openTimed();
  expect(shows("The office is closed on Monday")).toBe(true);
  await runOut();
  expect([ranOut(), shows("The office is closed on Monday")]).toEqual([false, false]);
});

it("closes an entry whose time ran out when the app goes to the back", async () => {
  const runOut = await openTimed();
  await tap(change);
  await runOut();
  native.state = "background";
  [...native.app].forEach(fn => fn("background"));
  await screen.settle();
  expect([section(), shows("The office is closed on Monday")]).toEqual([undefined, false]);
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
  const { source, roles } = await openMemoryApi({ companyId: "c1", session: getAuthSessionSnapshot, lifetime: new AbortController().signal });
  const offered = (await roles)!;
  const read = vi.fn(offered.read), seen = vi.fn(), port = { ...offered, read };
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

/** Somebody has written a correction of the saved entry, and it waits for a review. */
const correct = async () => {
  await openSaved();
  screen.all().find(n => n.type === "TextInput")!.props.onChangeText("Invoices go out on Monday");
  await tap(t("memory.propose"));
  await tap(t("memory.propose"));
  expect(shows("Proposed")).toBe(true);
};
const held = (label: string) => !!screen.button(label)!.props.disabled;
const openFirst = () => shows(t("memory.rolesOpen"));
const chooseWriter = async () => { await tap(change); await tap("Only the roles I choose"); await tap("writer"); };
const review = t("memory.reviewEdit"), replace = t("memory.replace"), refuse = t("memory.rejectEdit"), withdraw = t("memory.withdraw");

it("a correction is not decided while the choice of roles beside it is open, and the line says so", async () => {
  await correct();
  await chooseWriter();
  expect([openFirst(), held(withdraw), held(review)]).toEqual([true, true, false]);
  await tap(review);
  expect([openFirst(), held(replace), held(refuse)]).toEqual([true, true, true]);
  expect(picks()).toContain("writer *");
  await tap(save);
  expect(server.entries.saved!.roles).toEqual(["writer"]);
  expect([openFirst(), held(replace), held(refuse)]).toEqual([false, false, false]);
  await tap(replace);
  await tap(change);
  expect([openFirst(), held(replace)]).toEqual([true, true]);
  await tap(cancel);
  expect(openFirst()).toBe(false);
  await tap(replace);
  expect(server.corrected).toEqual(["APPROVE"]);
  expect(section()).toBeUndefined();
});

it.each<[string, string, string[]]>([["APPROVE", replace, [review, replace]], ["REJECT", refuse, [review, refuse]], ["UNDO", withdraw, [withdraw]]])(
  "a decision pressed in the same moment in which the choice was opened is none (%s)", async (action, label, way) => {
    await correct();
    for (const step of way) await tap(step);
    const press = screen.button(label)!.props.onPress, opened = screen.button(change)!.props.onPress;
    opened();
    press();
    await screen.settle();
    expect([server.corrected, picks().length]).toEqual([[], 2]);
    await tap(cancel);
    await tap(label);
    expect(server.corrected).toEqual([action]);
  });

it("a choice that was sent and not seen kept holds the decision too", async () => {
  await correct();
  await chooseWriter();
  server.next.push({ when: looking, as: "down" });
  await tap(save);
  expect([shows("Something went wrong"), openFirst(), held(withdraw)]).toEqual([true, true, true]);
  await tap(`Retry: ${TITLE}`);
  expect([openFirst(), held(withdraw)]).toEqual([false, false]);
});

it("no choice is opened while a decision is on its way", async () => {
  await correct();
  await tap(withdraw);
  const opened = screen.button(change)!.props.onPress, press = screen.button(withdraw)!.props.onPress;
  server.next.push({ when: path => path.endsWith("/edit"), as: "late" });
  press();
  opened();
  await screen.settle();
  expect([held(change), picks()]).toEqual([true, []]);
  server.release.forEach(done => done());
  await screen.settle();
  expect([server.corrected, section()]).toEqual([["UNDO"], undefined]);
});

it("a correction can be written beside an open choice", async () => {
  await openSaved();
  await chooseWriter();
  screen.all().find(n => n.type === "TextInput")!.props.onChangeText("Invoices go out on Monday");
  expect(openFirst()).toBe(false);
  await tap(t("memory.propose"));
  expect([openFirst(), held(t("memory.propose"))]).toEqual([false, false]);
  await tap(t("memory.propose"));
  expect([picks().includes("writer *"), openFirst(), held(withdraw)]).toEqual([true, true, true]);
});

it.each<[string, () => void]>([
  ["the review fails", () => server.next.push({ when: path => path.endsWith("/consent"), as: 500 })],
  ["the time is over", () => pass(300_001)],
])("an open choice stays when %s, and is kept with its next press", async (_, prepare) => {
  await correct();
  await chooseWriter();
  prepare();
  await tap(review);
  expect([shows("Something went wrong"), openFirst(), !!screen.button(review), picks().includes("writer *")]).toEqual([true, true, false, true]);
  await tap(save);
  expect([server.entries.saved!.roles, openFirst(), shows(t("memory.rolesSaved"))]).toEqual([["writer"], false, true]);
  await tap("Back");
  expect(shows("Something went wrong")).toBe(false);
  await tap(screenRow());
  expect(screen.button(t("memory.propose"))).toBeDefined();
});

it("without an open choice a failed review closes the entry, also after a choice in an entry before", async () => {
  await openSaved();
  await tap(change);
  await tap("Back");
  screen.unmount();
  await correct();
  await tap(change);
  await tap(cancel);
  server.next.push({ when: path => path.endsWith("/consent"), as: 500 });
  await tap(review);
  expect([section(), shows("Something went wrong"), shows("Invoices go out on Friday")]).toEqual([undefined, true, true]);
});

it("a right that is gone closes everything, an open choice too", async () => {
  await correct();
  await chooseWriter();
  server.next.push({ when: path => path.endsWith("/consent"), as: 403 });
  await tap(review);
  expect(screen.all()).toEqual([]);
});

const asking = { when: (path: string) => path.includes("/options"), as: "late" as const };
it("shows the saved entries before the server has said whether roles can be chosen, and the roles when it has", async () => {
  server.next.push(asking);
  await openSaved();
  expect([shows("Invoices go out on Friday"), section(), server.asked("/roles?")]).toEqual([true, undefined, 0]);
  server.release.forEach(done => done());
  await screen.settle();
  expect([shows("Invoices go out on Friday"), shows("Every agent role")]).toEqual([true, true]);
});

it.each([[true, "Every agent role"], [false, null]])("a yes waits until the server has said whether roles can be chosen (%s), a no does not", async (roles, now) => {
  server.options = { roles };
  server.next.push(asking);
  await openWaiting();
  pass(1_000);
  choose("Allow use in replies");
  expect([shows("Loading"), held(yes), shows(t("memory.rolesFirst"))]).toEqual([true, true, false]);
  choose("Do not allow use");
  expect(held(no)).toBe(false);
  choose("Allow use in replies");
  server.release.forEach(done => done());
  await screen.settle();
  expect([shows("Loading"), held(yes), !!section()]).toEqual([false, false, !!now]);
  // The page has just moved.
  await tap(yes);
  expect(server.decided).toEqual([]);
  pass(1_000);
  await tap(yes);
  expect(server.decided).toEqual([["waiting", "APPROVE", null]]);
});

it("an answer about the roles that comes after the visit changes nothing", async () => {
  server.next.push(asking);
  await openSaved();
  native.state = "background";
  [...native.app].forEach(fn => fn("background"));
  server.release.forEach(done => done());
  await screen.settle();
  expect(screen.all()).toEqual([]);
});

it("a late answer of an earlier visit does not take the roles of this one away", async () => {
  let answer!: (roles: undefined) => void;
  opened.once = api => ({ ...api, roles: new Promise(done => { answer = done; }) });
  await openSaved();
  useAppStore.setState({ token: "session-A2" });
  await screen.settle();
  await tap("Saved memories");
  await tap(screenRow());
  expect(shows("Every agent role")).toBe(true);
  answer(undefined);
  await screen.settle();
  expect(shows("Every agent role")).toBe(true);
});

it("has its words in every language", () => {
  const keys = ["Title", "Help", "All", "Only", "Some", "None", "Gone", "Change", "Save", "Saved", "Changed", "First", "Open"].map(key => `memory.roles${key}`);
  const english = keys.map(key => t(key));
  expect(new Set(english).size).toBe(keys.length);
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    const words = keys.map(key => t(key));
    if (locale !== "en") words.forEach((word, n) => expect([locale, keys[n], word]).not.toEqual([locale, keys[n], english[n]]));
    expect(t("memory.rolesSome", { roles: "writer" })).toContain("writer");
  }
});
