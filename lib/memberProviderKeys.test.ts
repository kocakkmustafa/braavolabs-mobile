// EKP-03: the member's own provider key on the phone. The client runs over the
// real apiFetch with a mocked network; the screen's production source runs with
// controlled hooks (handler evidence, not a native mount). Synthetic keys only.
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
const stored = vi.hoisted(() => vi.fn());
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: stored } }));
import * as client from "./memberProviderKeys";
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { classifyPath } from "./offlineRouting";
import { observedSources } from "./costSources";

const { memberKeys, MemberKeyError, validMemberKey } = client;
const KEY = "sk-synthetic-phone-0123456789";
const fetcher = vi.fn();
const answer = (status: number, body?: unknown) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
beforeEach(() => { fetcher.mockReset(); stored.mockReset(); vi.stubGlobal("fetch", fetcher); setLocale("en", { persist: false }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("member key client", () => {
  it("is OFF, and speaks the platform contract", async () => {
    expect(client.MEMBER_PROVIDER_KEYS).toBe(false);
    fetcher.mockResolvedValueOnce(answer(200, { providers: ["OPENAI", "NOPE", 7, "toString"] }));
    expect(await memberKeys.list("tok", "team-1")).toEqual(["OPENAI"]);
    fetcher.mockResolvedValue(answer(204));
    await memberKeys.set("tok", "team-1", "OPENAI", KEY, () => true);
    await memberKeys.remove("tok", "team-1", "OPENAI", () => true);
    const sent = fetcher.mock.calls.map(([url, init]) => [init.method, String(url).replace(/^.*\/member/, "/member"), init.body]);
    expect(sent).toEqual([
      ["GET", "/member-provider-keys/team-1", undefined],
      ["PUT", "/member-provider-keys/team-1/OPENAI", JSON.stringify({ apiKey: KEY })],
      ["DELETE", "/member-provider-keys/team-1/OPENAI", undefined],
    ]);
    expect(stored).not.toHaveBeenCalled();
  });

  it("sends nothing for a bad key, provider or team", async () => {
    for (const bad of ["", "two words", "line\nbreak", "anahtarı", "x".repeat(8193)]) {
      expect(validMemberKey(bad)).toBe(false);
      await expect(memberKeys.set("tok", "team-1", "OPENAI", bad, () => true)).rejects.toMatchObject({ code: "invalid" });
    }
    await expect(memberKeys.set("tok", "../users", "OPENAI", KEY, () => true)).rejects.toMatchObject({ code: "invalid" });
    await expect(memberKeys.remove("tok", "team-1", "constructor" as never, () => true)).rejects.toMatchObject({ code: "invalid" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("turns every failure into a code without the key or server text", async () => {
    const cases: [number, unknown, string][] = [
      [400, { error: `bad ${KEY}` }, "invalid"], [401, { error: KEY }, "auth"], [404, { error: "Not found" }, "disabled"],
      [404, { error: "Member credential unavailable" }, "notMember"], [429, {}, "rate"], [500, { error: KEY }, "failed"],
    ];
    for (const [status, body, code] of cases) {
      fetcher.mockResolvedValue(answer(status, body));
      const err = await memberKeys.set("tok", "team-1", "OPENAI", KEY, () => true).catch(e => e);
      expect(err).toBeInstanceOf(MemberKeyError);
      expect(err.code).toBe(code);
      expect(JSON.stringify([err.message, String(err.stack), err.cause ?? null])).not.toContain(KEY);
    }
    fetcher.mockRejectedValue(new Error(KEY));
    await expect(memberKeys.set("tok", "team-1", "OPENAI", KEY, () => true)).rejects.toMatchObject({ code: "failed", message: "failed" });
    fetcher.mockResolvedValue(answer(200, { providers: "OPENAI" }));
    await expect(memberKeys.list("tok", "team-1")).rejects.toMatchObject({ code: "failed" });
  });

  it("stays available while new AI requests are blocked: this route and these methods only", () => {
    const at = (method: string, path: string) => classifyPath(path, method, true);
    expect(at("PUT", "/member-provider-keys/team-1/OPENAI")).toBe("infra");
    expect(at("DELETE", "/member-provider-keys/team-1/OPENAI")).toBe("infra");
    expect(at("POST", "/member-provider-keys/team-1/OPENAI")).toBe("unknown-write");
    for (const path of ["/member-provider-keys/team-1", "/member-provider-keys/team-1/OPENAI/x", "/member-provider-keys/../OPENAI"]) {
      expect(at("PUT", path)).toBe("unknown-write");
    }
  });
});

it("names a member's key and payer only together in the run's cost sources", () => {
  const read = (keySource: string, payer: string) => observedSources({ version: "run-cost-source.v1", status: "observed",
    sources: [{ model: "deepseek-chat", keySource, payer }] });
  expect(read("member", "member")).toEqual([{ model: "deepseek-chat", keySource: "member", payer: "member" }]);
  expect(read("member", "tenant")).toEqual([]);
  expect(read("byok-default", "member")).toEqual([]);
});

it("has every text in all 14 languages, with the provider's name filled in", () => {
  const screen = readFileSync(new URL("../app/settings/provider-keys.tsx", import.meta.url), "utf8");
  const keys = [...new Set([...screen.matchAll(/"((?:providerKeys)\.[A-Za-z]+)"/g)].map(m => m[1])),
    ...["disabled", "invalid", "auth", "notMember", "rate", "failed", "read"].map(code => `providerKeys.err.${code}`),
    "providerKeys.subtitle", "runDetail.memberKey", "runDetail.memberPayer"];
  expect(keys.length).toBeGreaterThan(22);
  expect(SUPPORTED_LOCALES).toHaveLength(14);
  const english = keys.map(key => t(key as never, { provider: "OpenAI" }));
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    keys.forEach((key, i) => {
      const text = t(key as never, { provider: "OpenAI" });
      expect(text, `${locale} ${key}`).not.toBe(key);
      expect(text, `${locale} ${key}`).not.toMatch(/[{}]/);
      if (english[i].includes("OpenAI")) expect(text, `${locale} ${key}`).toContain("OpenAI");
      if (english[i].length > 30 && locale !== "en") expect(text, `${locale} ${key}`).not.toBe(english[i]);
    });
  }
});

type Node = { type: unknown; props: Record<string, any> };
const source = ts.transpileModule(readFileSync(new URL("../app/settings/provider-keys.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

function mount(options: { on?: boolean; teams?: { id: string; name: string }[]; os?: string } = {}) {
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let s = 0, r = 0, blur: (() => void) | undefined, focus: (() => () => void) | undefined;
  let appState: ((state: string) => void) | undefined;
  const session = { token: "tok", generation: 1 };
  const alert = vi.fn();
  const announce = vi.fn();
  const keyboard: { open: boolean; shown?: () => void } = { open: false };
  const frames = new Map<string, string>();
  const scrollTo = vi.fn();
  const keys = { list: vi.fn(async (..._: unknown[]) => ["OPENAI"]), set: vi.fn(async (..._: unknown[]) => undefined), remove: vi.fn(async (..._: unknown[]) => undefined) };
  const listCompanies = vi.fn(async () => options.teams ?? [{ id: "team-1", name: "Synthetic team" }]);
  const element = (type: unknown, props: Node["props"]): Node => ({ type, props: props ?? {} });
  const modules: Record<string, unknown> = {
    react: {
      useState: (initial: unknown) => { const i = s++; if (!(i in states)) states[i] = initial; return [states[i], (next: unknown) => { states[i] = next; }]; },
      useRef: (initial: unknown) => refs[r++] ??= { current: initial },
      useCallback: (fn: unknown) => fn,
    },
    "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "Fragment" },
    "react-native": { Alert: { alert }, AppState: { addEventListener: (_: string, fn: typeof appState) => { appState = fn; return { remove: () => { appState = undefined; } }; } },
      Keyboard: { isVisible: () => keyboard.open, addListener: (name: string, fn: () => void) => { if (name === "keyboardDidShow") keyboard.shown = fn; return { remove: () => { keyboard.shown = undefined; } }; } }, KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: options.os ?? "ios" }, Pressable: "Pressable", ScrollView: "ScrollView", Text: "Text", View: "View" },
    "expo-router": { useFocusEffect: (fn: typeof focus) => { focus ??= fn; } },
    "../../lib/announceCommand": { announceCommand: announce },
    "../../lib/api": { api: { listCompanies } },
    "../../lib/i18n": { useT: () => t },
    "../../lib/memberProviderKeys": { ...client, MEMBER_PROVIDER_KEYS: options.on ?? true, memberKeys: keys },
    "../../lib/store": { useAppStore: (pick: (v: object) => unknown) => pick({ sessionGeneration: session.generation }),
      getAuthSessionSnapshot: () => ({ ...session }), isAuthSessionCurrent: (was: typeof session) => was.generation === session.generation },
    "../../lib/useTheme": { useTheme: () => ({ colors: {} }) },
    ...Object.fromEntries(["BackHeader", "Button", "GlassCard", "Input", "MeshBackground"].map(n => [`../../components/${n}`, { [n]: n }])),
  };
  const exports: Record<string, (props?: object) => Node> = {};
  runInNewContext(source, { exports, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: never) => clearTimeout(id), require: (name: string) => { if (!(name in modules)) throw new Error(name); return modules[name]; } });
  const nodes = (value: unknown): Node[] => Array.isArray(value) ? value.flatMap(nodes)
    : value && typeof value === "object" && "props" in value ? [value as Node, ...nodes((value as Node).props.children)] : [];
  const render = () => { s = r = 0; return nodes(exports.ProviderKeys()); };
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const ui = {
    keys, alert, announce, listCompanies, session, settle, states, keyboard, scrollTo, nodes: render,
    /** What the native side does: hands the page to its ref, then reports sizes. A card's frame equal to the last one reported is left out. */
    layout: (sizes: { page?: number; cards?: Record<string, [top: number, height: number]>; form?: number }) => {
      const tree = render();
      const event = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 360, height } } });
      const page = tree.find(n => n.type === "ScrollView")!;
      page.props.ref.current = { scrollTo };
      if (sizes.form) tree.find(n => n.type === "View" && n.props.onLayout)!.props.onLayout(event(60, sizes.form));
      for (const [name, [top, height]] of Object.entries(sizes.cards ?? {})) {
        const card = tree.find(n => n.type === "GlassCard" && nodes(n.props.children).some(c => c.props.children === name))!;
        if (!card.props.onLayout || frames.get(name) === `${top} ${height}`) continue;
        frames.set(name, `${top} ${height}`);
        card.props.onLayout(event(top, height));
      }
      if (sizes.page) page.props.onLayout(event(100, sizes.page));
    },
    screen: () => nodes(exports.default()),
    input: () => render().find(n => n.type === "Input"),
    words: () => render().flatMap(n => [n.props.children].flat().filter(c => typeof c === "string")).join(" | "),
    press: async (label: string) => {
      const node = render().find(n => (n.props.accessibilityLabel ?? n.props.children) === label);
      if (!node) throw new Error("no control: " + label);
      if (!node.props.disabled) node.props.onPress();
      await settle();
    },
    type: (text: string) => ui.input()!.props.onChangeText(text),
    leave: () => { blur?.(); blur = undefined; },
    back: async () => { render(); blur = focus!(); await settle(); },
    /** The words inside the card of one provider. */
    card: (name: string) => {
      const card = render().find(n => n.type === "GlassCard" && nodes(n.props.children).some(c => c.props.children === name))!;
      return nodes(card.props.children).flatMap(n => [n.props.children].flat().filter(c => typeof c === "string")).join(" | ");
    },
    background: (state = "inactive") => appState?.(state),
    open: async () => { render(); blur = focus!(); await settle(); return ui; },
  };
  return ui;
}

describe("provider keys screen", () => {
  it("OFF: says so and asks the server nothing", () => {
    const ui = mount({ on: false });
    const tree = ui.screen();
    expect(tree.some(n => n.props.children === t("providerKeys.err.disabled"))).toBe(true);
    expect(tree.some(n => typeof n.type === "function")).toBe(false);
    expect(ui.listCompanies).not.toHaveBeenCalled();
  });

  it("registers a key through a masked field, sends it once and keeps nothing", async () => {
    const ui = await mount().open();
    expect(ui.keys.list).toHaveBeenCalledWith("tok", "team-1");
    await ui.press(`Groq: ${t("providerKeys.add")}`);
    expect(ui.input()!.props).toMatchObject({ secureTextEntry: true, autoCorrect: false, autoCapitalize: "none", autoComplete: "off",
      textContentType: "none", importantForAutofill: "no", value: "" });
    ui.type(` ${KEY}\n`);
    ui.keys.list.mockResolvedValue(["GROQ", "OPENAI"]);
    await ui.press(t("providerKeys.save"));
    expect(ui.keys.set.mock.calls).toEqual([["tok", "team-1", "GROQ", KEY, expect.any(Function)]]);
    expect(ui.words()).toContain(t("providerKeys.saved"));
    expect(ui.input()).toBeUndefined();
    expect(ui.words().split(t("providerKeys.added"))).toHaveLength(3);
    expect(JSON.stringify([ui.states, ui.announce.mock.calls, ui.alert.mock.calls])).not.toContain(KEY);
  });

  it("replaces an existing key and refuses a malformed one before sending", async () => {
    const ui = await mount().open();
    await ui.press(`OpenAI: ${t("providerKeys.replace")}`);
    ui.type("two words");
    await ui.press(t("providerKeys.save"));
    expect(ui.words()).toContain(t("providerKeys.err.invalid"));
    expect(ui.keys.set).not.toHaveBeenCalled();
    ui.type(KEY);
    await ui.press(t("providerKeys.save"));
    expect(ui.keys.set.mock.calls).toEqual([["tok", "team-1", "OPENAI", KEY, expect.any(Function)]]);
  });

  it("removes only after the question, and not for a team left meanwhile", async () => {
    const ui = await mount({ teams: [{ id: "team-1", name: "One" }, { id: "team-2", name: "Two" }] }).open();
    expect(ui.keys.list).not.toHaveBeenCalled(); // two teams: the member chooses
    await ui.press("One");
    const ask = async () => { await ui.press(`OpenAI: ${t("providerKeys.remove")}`); return ui.alert.mock.lastCall![2][1].onPress as () => void; };
    const stale = await ask();
    expect(ui.keys.remove).not.toHaveBeenCalled();
    await ui.press("Two");
    stale();
    expect(ui.keys.remove).not.toHaveBeenCalled();
    ui.keys.list.mockResolvedValue([]);
    (await ask())();
    await ui.settle();
    expect(ui.keys.remove.mock.calls).toEqual([["tok", "team-2", "OPENAI", expect.any(Function)]]);
    expect(ui.words()).toContain(t("providerKeys.removed"));
    expect(ui.words()).not.toContain(t("providerKeys.added"));
  });

  it("drops the typed key when the app leaves the foreground, the screen, the team or the form", async () => {
    const ui = await mount({ teams: [{ id: "team-1", name: "One" }, { id: "team-2", name: "Two" }] }).open();
    const typed = async () => { await ui.press(`Groq: ${t("providerKeys.add")}`); ui.type(KEY); expect(JSON.stringify(ui.states)).toContain(KEY); };
    const gone = () => expect(JSON.stringify(ui.states)).not.toContain(KEY);
    await ui.press("One");
    for (const state of ["inactive", "background"]) {
      await ui.press(`Groq: ${t("providerKeys.add")}`).catch(() => undefined);
      ui.type(KEY);
      ui.background(state);
      gone();
    }
    await ui.press(t("common.cancel"));
    await typed(); await ui.press(t("common.cancel")); gone();
    await typed(); await ui.press("Two"); gone();
    await typed(); ui.leave(); gone();
    expect(ui.keys.set).not.toHaveBeenCalled();
  });

  it("does not repeat an unclear write: it reads the list again and says so", async () => {
    const ui = await mount().open();
    await ui.press(`Groq: ${t("providerKeys.add")}`);
    ui.type(KEY);
    ui.keys.set.mockRejectedValueOnce(new MemberKeyError("failed"));
    ui.keys.list.mockResolvedValue(["GROQ", "OPENAI"]);
    await ui.press(t("providerKeys.save"));
    expect(ui.keys.set).toHaveBeenCalledTimes(1);
    expect(ui.words()).toContain(t("providerKeys.err.failed"));
    expect(ui.words().split(t("providerKeys.added"))).toHaveLength(3);
    expect(JSON.stringify(ui.states)).not.toContain(KEY);
  });

  it("says the result in the provider's own card", async () => {
    const ui = await mount().open();
    await ui.press(`Zhipu GLM: ${t("providerKeys.add")}`);
    ui.type("two words");
    await ui.press(t("providerKeys.save"));
    expect(ui.card("Zhipu GLM")).toContain(t("providerKeys.err.invalid"));
    expect(ui.words().split(t("providerKeys.err.invalid"))).toHaveLength(2);
  });

  it("shows no old list when it cannot be read after a write", async () => {
    for (const saved of [true, false]) {
      const ui = await mount().open();
      await ui.press(`Groq: ${t("providerKeys.add")}`);
      ui.type(KEY);
      if (!saved) ui.keys.set.mockRejectedValueOnce(new MemberKeyError("failed"));
      ui.keys.list.mockRejectedValueOnce(new MemberKeyError("failed"));
      await ui.press(t("providerKeys.save"));
      expect(ui.words()).toContain(t(saved ? "providerKeys.saved" : "providerKeys.err.failed"));
      expect(ui.words()).not.toContain(t("providerKeys.none"));
      ui.keys.list.mockResolvedValue(["GROQ"]);
      await ui.press(t("common.retry"));
      expect(ui.card("Groq")).toContain(t("providerKeys.added"));
    }
  });

  it("reads the list again for somebody who left and came back during a write, and only then", async () => {
    for (const back of [true, false]) {
      const ui = await mount().open();
      await ui.press(`Groq: ${t("providerKeys.add")}`);
      ui.type(KEY);
      let done!: () => void;
      ui.keys.set.mockImplementationOnce(() => new Promise<undefined>(resolve => { done = () => resolve(undefined); }));
      await ui.press(t("providerKeys.save"));
      ui.leave();
      if (back) await ui.back();
      const reads = ui.keys.list.mock.calls.length;
      ui.keys.list.mockResolvedValue(["GROQ"]);
      done();
      await ui.settle();
      ui.words(); // the render that hands the loaded teams to the screen
      expect(ui.keys.list.mock.calls.length - reads).toBe(back ? 1 : 0);
      if (back) expect(ui.card("Groq")).toContain(t("providerKeys.added"));
    }
  });

  it("does the same when they leave during the read after the write", async () => {
    const ui = await mount().open();
    await ui.press(`Groq: ${t("providerKeys.add")}`);
    ui.type(KEY);
    let done!: () => void;
    ui.keys.list.mockImplementationOnce(() => new Promise<string[]>(resolve => { done = () => resolve(["OPENAI"]); }));
    await ui.press(t("providerKeys.save"));
    ui.leave();
    await ui.back();
    ui.keys.list.mockResolvedValue(["GROQ"]);
    done();
    await ui.settle();
    ui.words();
    expect(ui.card("Groq")).toContain(t("providerKeys.added"));
    expect(ui.card("OpenAI")).toContain(t("providerKeys.none"));
  });

  it("shows nothing of an earlier visit on return, and offers a retry when the teams cannot be read", async () => {
    const ui = await mount().open();
    expect(ui.words()).toContain(t("providerKeys.added"));
    ui.leave();
    ui.listCompanies.mockRejectedValueOnce(new Error("down"));
    await ui.back();
    expect(ui.words()).not.toContain(t("providerKeys.added"));
    expect(ui.words()).toContain(t("providerKeys.err.read"));
    ui.keys.list.mockResolvedValue([]);
    await ui.press(t("common.retry"));
    expect(ui.words()).not.toContain(t("providerKeys.added"));
    expect(ui.card("OpenAI")).toContain(t("providerKeys.none"));
  });

  it("ignores an answer for an earlier sign-in or a screen that was left", async () => {
    for (const end of ["sign-in", "leave"] as const) {
      const ui = await mount().open();
      await ui.press(`Groq: ${t("providerKeys.add")}`);
      ui.type(KEY);
      let done!: () => void;
      ui.keys.set.mockImplementationOnce(() => new Promise<undefined>(resolve => { done = () => resolve(undefined); }));
      await ui.press(t("providerKeys.save"));
      const mayReplay = ui.keys.set.mock.lastCall![4] as () => boolean;
      expect(mayReplay()).toBe(true);
      if (end === "sign-in") ui.session.generation++; else ui.leave();
      expect(mayReplay()).toBe(false); // a refreshed sign-in does not send the key for somebody who left
      done();
      await ui.settle();
      expect(ui.words()).not.toContain(t("providerKeys.saved"));
    }
  });

  describe("with the keyboard open", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const openForm = async (os: string) => {
      const ui = await mount({ os }).open();
      ui.layout({ page: 700, cards: { OpenAI: [300, 200], Groq: [900, 120] } });
      await ui.press(`Groq: ${t("providerKeys.add")}`);
      ui.layout({ form: 170, cards: { Groq: [900, 250] } });
      vi.runAllTimers();
      expect(ui.scrollTo).not.toHaveBeenCalled(); // the card grew without a keyboard: no jump
      return ui;
    };

    it("has a page that gets shorter, and a ref the styling wrapper does not swallow", async () => {
      const ui = await openForm("ios");
      const box = ui.nodes().find(n => n.type === "KeyboardAvoidingView")!;
      expect(box.props).toMatchObject({ behavior: "padding", style: { flex: 1 } });
      expect(box.props.children).toMatchObject({ type: "ScrollView", props: { cssInterop: false, keyboardShouldPersistTaps: "handled" } });
    });

    it.each([["ios", 0], ["android", 300]])("%s: brings the card down to its last button above the keyboard", async (os, wait) => {
      const ui = await openForm(os);
      ui.layout({ page: 400 }); // the keyboard took 300
      if (wait) { vi.advanceTimersByTime(wait - 1); expect(ui.scrollTo).not.toHaveBeenCalled(); }
      vi.advanceTimersByTime(1);
      expect(ui.scrollTo.mock.calls).toEqual([[{ y: 900 + 250 - 400, animated: true }]]);
      // Its animation is over: only now has the page its final length on iOS.
      ui.keyboard.open = true;
      ui.keyboard.shown!();
      vi.runAllTimers();
      expect(ui.scrollTo.mock.calls).toEqual(Array(2).fill([{ y: 900 + 250 - 400, animated: true }]));
      // An error above the field pushes Save down: the page follows. A card that gets lower again does not move it.
      ui.layout({ cards: { Groq: [900, 310] } });
      vi.runAllTimers();
      expect(ui.scrollTo.mock.lastCall).toEqual([{ y: 900 + 310 - 400, animated: true }]);
      ui.layout({ cards: { Groq: [900, 250], OpenAI: [300, 260] } });
      vi.runAllTimers();
      expect(ui.scrollTo).toHaveBeenCalledTimes(3);
    });

    it("finds the card that was open before, not the one opened in between", async () => {
      const ui = await openForm("ios");
      await ui.press(`OpenAI: ${t("providerKeys.replace")}`);
      ui.layout({ form: 170, cards: { OpenAI: [300, 250], Groq: [950, 120] } });
      await ui.press(`Groq: ${t("providerKeys.add")}`);
      ui.layout({ form: 170, cards: { OpenAI: [300, 200], Groq: [900, 250] } });
      ui.layout({ page: 400 });
      vi.runAllTimers();
      expect(ui.scrollTo.mock.calls).toEqual([[{ y: 900 + 250 - 400, animated: true }]]);
    });

    it("keeps the field and Save in a window too low for the whole card, and never scrolls above the top", async () => {
      const low = await openForm("ios");
      low.layout({ page: 180 });
      vi.runAllTimers();
      expect(low.scrollTo.mock.lastCall).toEqual([{ y: 900 + 250 - 16 - 170 - 8, animated: true }]);
      const high = await openForm("ios");
      high.layout({ cards: { Groq: [20, 250] } });
      high.layout({ page: 400 });
      vi.runAllTimers();
      expect(high.scrollTo.mock.lastCall).toEqual([{ y: 0, animated: true }]);
    });

    it("scrolls once for a keyboard that grows, and not at all when it or the form closes before the wait is over", async () => {
      const grows = await openForm("android");
      grows.keyboard.open = true;
      grows.layout({ page: 400 });
      vi.advanceTimersByTime(200);
      grows.layout({ page: 380 });
      vi.advanceTimersByTime(200);
      grows.layout({ page: 390 }); // the keyboard got a little shorter, still open
      vi.runAllTimers();
      expect(grows.scrollTo.mock.calls).toEqual([[{ y: 900 + 250 - 390, animated: true }]]);
      const closes = await openForm("android");
      closes.layout({ page: 400 });
      vi.advanceTimersByTime(100);
      closes.layout({ page: 700 });
      vi.runAllTimers();
      expect(closes.scrollTo).not.toHaveBeenCalled();
      const cancelled = await openForm("android");
      cancelled.layout({ page: 400 });
      await cancelled.press(t("common.cancel"));
      vi.runAllTimers();
      expect(cancelled.scrollTo).not.toHaveBeenCalled();
    });

    it("leaves the page alone when the window gets shorter without an open form", async () => {
      const ui = await openForm("ios");
      await ui.press(t("common.cancel"));
      ui.layout({ page: 400 });
      ui.keyboard.shown!();
      vi.runAllTimers();
      expect(ui.scrollTo).not.toHaveBeenCalled();
      ui.leave();
      expect(ui.keyboard.shown).toBeUndefined();
    });
  });

  it("offers a retry when the teams or the list cannot be read, and names a missing team", async () => {
    const ui = mount();
    ui.listCompanies.mockRejectedValueOnce(new Error("down"));
    await ui.open();
    expect(ui.words()).toContain(t("providerKeys.err.read"));
    ui.keys.list.mockRejectedValueOnce(new MemberKeyError("disabled"));
    await ui.press(t("common.retry"));
    expect(ui.words()).toContain(t("providerKeys.err.disabled"));
    await ui.press(t("common.retry"));
    expect(ui.words()).toContain(t("providerKeys.added"));
    expect((await mount({ teams: [] }).open()).words()).toContain(t("providerKeys.noTeam"));
  });
});
