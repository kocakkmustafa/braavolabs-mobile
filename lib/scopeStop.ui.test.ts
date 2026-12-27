import { readFileSync } from "node:fs";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ONY-05: the real section with the real api client, store and texts, from the presses to the requests. The server is
// synthetic. Not a device test.
const ui = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "Pressable", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  Alert: { alert: ui.alert }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import { ScopeStopSection } from "../components/ScopeStopSection";
import { setLocale, SUPPORTED_LOCALES } from "./i18n";
import { classifyPath } from "./offlineRouting";
import { readLatches, scopeStopEnabled } from "./scopeStop";
import { SCOPE_STOP_COPY, scopeStopText as say } from "./scopeStopCopy";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const T0 = "2026-12-23T08:00:00.000Z";
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const latch = (o: object = {}) => ({ id: "l1", scope: "company", targetId: "c1", targetName: "Acme", reason: null, engagedBy: "u1", engagedByName: "Kim", engagedAt: T0, ...o });
let latches: any[], list: any, lists: any, change: any, posts: { path: string; body: any }[], calls: string[];
let screen: ReturnType<typeof mountScreen>;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  latches = []; list = lists = change = null; posts = []; calls = [];
  ui.alert.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    calls.push(path);
    if (path === "/companies") return lists ?? reply([{ id: "c1", name: "Acme" }]);
    if (path === "/companies/c1/agents") return lists ?? reply([{ id: "a1", name: "Ada" }]);
    if ((init.method ?? "GET") === "GET") return list ?? reply({ latches });
    const body = JSON.parse(init.body);
    posts.push({ path, body });
    if (change === "cut") throw new TypeError("Network request failed");
    if (change) return change;
    if (path.endsWith("/release")) { latches = []; return reply({ success: true, scope: body.scope, released: ["l1"] }); }
    latches = [latch({ scope: body.scope, targetId: body.id ?? "t1", targetName: body.id === "a1" ? "Ada" : null })];
    return reply({ success: true, scope: body.scope, latchId: "l1", stopped: ["r1"], ended: [], failed: [] });
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const open = async () => { screen = mountScreen(() => createElement(ScopeStopSection, { token: "token-A" })); await screen.settle(); };
const press = async (label: string) => { screen.press(label); await screen.settle(); };
const shown = () => screen.texts().join("\n");
/** The last question: its words, and the press on its action. */
const question = () => ui.alert.mock.calls.at(-1)!;
const confirm = async () => { question()[2][1].onPress(); await screen.settle(); };

describe("the server's Stop on the phone", () => {
  it("draws nothing while the server answers 404, and asks for nothing else", async () => {
    list = reply({ error: "Not found" }, 404);
    await open();
    expect(screen.all()).toEqual([]);
    expect(calls).toEqual(["/governance/scope-stop"]);
  });

  it("shows what is stopped, by whom, since when and why", async () => {
    latches = [latch({ reason: "budget" }), latch({ id: "l2", scope: "tenant", targetId: "t1", targetName: null, engagedByName: null })];
    await open();
    expect(shown()).toContain("Stopped: company Acme");
    expect(shown()).toMatch(/by Kim, since .*2026/);
    expect(shown()).toContain("Reason: budget");
    expect(shown()).toContain("Stopped: the whole team");
    expect(shown()).toMatch(/by u1, since/);
  });

  it("stops the whole team, only after the question that names it and says when running work ends", async () => {
    await open();
    expect(shown()).toContain(say("none"));
    await press(say("stop")); await press(say("stop"));
    expect(question().slice(0, 2)).toEqual(["Stop all work of the whole team, in every company?", say("how")]);
    expect(posts).toEqual([]);
    await confirm();
    expect(posts).toEqual([{ path: "/governance/scope-stop", body: { scope: "tenant" } }]);
    expect(shown()).toContain("The stop is on. Runs cancelled: 1.");
    expect(shown()).toContain("Stopped: the whole team");
  });

  it("locks one agent of a company and releases it", async () => {
    await open();
    await press(say("stop")); await press(say("company", { name: "Acme" })); await press(say("agent", { name: "Ada" })); await press(say("stop"));
    expect(question()[0]).toBe("Lock the agent Ada and stop every run that can use it?");
    await confirm();
    expect(posts.at(-1)!.body).toEqual({ scope: "agent", id: "a1" });
    await press(`${say("release")}: Ada`);
    expect(question().slice(0, 2)).toEqual(["Release the lock of the agent Ada?", say("releaseHow")]);
    await confirm();
    expect(posts.at(-1)).toEqual({ path: "/governance/scope-stop/release", body: { scope: "agent", id: "a1" } });
    expect(shown()).toContain(say("released"));
    expect(shown()).toContain(say("none"));
  });

  it("a choice of a company is not kept when the whole team is chosen again", async () => {
    await open();
    await press(say("stop")); await press(say("company", { name: "Acme" })); await press(say("team")); await press(say("stop"));
    expect(question()[0]).toContain("whole team");
    expect(shown()).not.toContain("Agent: Ada");
  });

  it.each([["a failing server", () => reply({ error: "down" }, 500)], ["an unreadable answer", () => reply({})], ["an unknown entry", () => reply({ latches: [latch(), { id: 1 }] })]])(
    "%s is unknown, never 'nothing is stopped', and the stop stays usable", async (_name, answer) => {
      list = answer(); lists = reply({ error: "down" }, 500);
      await open();
      expect(shown()).toContain(say("unknown"));
      expect(shown()).not.toContain(say("none"));
      await press(say("stop"));
      expect(shown()).toContain(say("partialList"));
      await press(say("stop")); await confirm();
      expect(posts).toEqual([{ path: "/governance/scope-stop", body: { scope: "tenant" } }]);
    });

  it("shows a refusal as a sentence with the server's words below; a lost or strange answer is unclear", async () => {
    latches = [latch()];
    await open();
    const release = async () => { await press(`${say("release")}: Acme`); await confirm(); };
    change = reply({ error: "Insufficient permissions" }, 403);
    await release();
    expect(shown()).toContain("The server refused this.\nInsufficient permissions");
    expect(shown()).toContain("Stopped: company Acme");
    for (const answer of ["cut", reply({ error: "x" }, 502), reply({}), reply({ success: true, scope: "tenant", released: [] })]) {
      change = answer;
      await release();
      expect(shown()).toContain(say("unclear"));
    }
    change = reply({ success: false, scope: "tenant", latchId: "l", stopped: [], ended: [], failed: ["r1", "r2"] });
    await press(say("stop")); await press(say("stop")); await confirm();
    expect(shown()).toContain(say("partial", { count: 2 }));
  });

  it("two confirmations in one frame send one stop", async () => {
    await open();
    await press(say("stop")); await press(say("stop"));
    const twice = question()[2][1].onPress;
    twice(); twice();
    await screen.settle();
    expect(posts).toHaveLength(1);
  });

  it("after a change of the account the open question sends nothing", async () => {
    await open();
    await press(say("stop")); await press(say("stop"));
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    await confirm();
    expect(posts).toEqual([]);
  });
});

it("is off in the shipped build; the settings screen mounts it only with the switch", () => {
  expect(scopeStopEnabled()).toBe(false);
  vi.stubEnv("EXPO_PUBLIC_ONY05_SCOPE_STOP", "1");
  expect(scopeStopEnabled()).toBe(true);
  expect(readFileSync(new URL("../app/settings/index.tsx", import.meta.url), "utf8"))
    .toContain("{token && scopeStopEnabled() ? <ScopeStopSection key={sessionGeneration} token={token} /> : null}");
});

it("stopping and releasing stay possible in offline mode; nothing near them does", () => {
  expect(classifyPath("/governance/scope-stop", "POST", true)).toBe("infra");
  expect(classifyPath("/governance/scope-stop/release", "POST", true)).toBe("infra");
  for (const [path, method] of [["/governance/scope-stop", "DELETE"], ["/governance/scope-stop/x", "POST"], ["/governance/hard-stop/r1", "POST"]]) {
    expect(classifyPath(path, method, true), `${method} ${path}`).toBe("unknown-write");
  }
});

it("has every text in all fourteen languages with the same placeholders", () => {
  const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  expect(Object.keys(SCOPE_STOP_COPY).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    for (const [key, en] of Object.entries(SCOPE_STOP_COPY.en)) {
      const own = SCOPE_STOP_COPY[locale][key as keyof typeof SCOPE_STOP_COPY.en];
      expect(own?.trim(), `${locale}:${key}`).toBeTruthy();
      expect(marks(own), `${locale}:${key}`).toBe(marks(en));
    }
  }
});

it("reads only complete entries", () => {
  expect(readLatches({ latches: [latch({ targetName: undefined })] })[0]).toMatchObject({ targetName: null, targetId: "c1" });
  for (const bad of [null, {}, { latches: [null] }, { latches: [latch({ engagedAt: "soon" })] }, { latches: [latch({ scope: "x" })] }]) expect(() => readLatches(bad)).toThrow();
});
