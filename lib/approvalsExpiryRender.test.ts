import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { buttonRow } from "./buttonRow";

vi.mock("react-native", () => ({
  I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
import { isOutside, takenBack } from "./outsideAsk";
import { setLocale, t } from "./i18n";
import { askedAgainKey, blockedKey, goneKey, onlyNoOf, waitingDate, waitingLines } from "./approvalOpen";
import { approvalExpiry, expiryAnnouncement, expiryLabel, expiryStage, refreshExpiry, approvalActionLabel, answerCounter, ANSWER_MAX_CHARS } from "./decisionQueue";
import { asText } from "./exactText";
import { controlTitle } from "./controlWords";
import { decisionHint } from "./decisionSpeech";
import { approvalAmount, contentCut, isGuessed, normalizeApprovalDetails, outsideBills } from "./inboxModel";
import { mediaIdOf } from "./keptMedia";

// BRA-539: draw the actual Approvals-tab ApprovalCard (the TypeScript source of app/(tabs)/approvals.tsx,
// compiled with the same `element` factory as authEntryControls.test.ts) with a controlled hook runtime
// and the real translator. This proves what the card shows and offers for the clock/server expiry states,
// with the flag on and off. It is source-level evidence, NOT React Native mounting or VoiceOver output.
const repo = new URL("../", import.meta.url);
const file = ts.createSourceFile("approvals.tsx", readFileSync(new URL("app/(tabs)/approvals.tsx", repo), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const decl = file.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === "ApprovalCard");
if (!decl) throw Error("Missing actual declaration: ApprovalCard");
const code = ts.transpileModule(decl.getText(file), { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
} }).outputText.replace(/^"use strict";\s*/, "").trim();

type El = { type: unknown; props: Record<string, any>; children: unknown[] };
const element = (type: unknown, props: Record<string, any> | null, ...children: unknown[]): El => ({ type, props: props ?? {}, children });
const all = (v: unknown): El[] => Array.isArray(v) ? v.flatMap(all) : v && typeof v === "object" && "type" in v ? [v as El, ...(v as El).children.flatMap(all)] : [];
const textOf = (n: El): string => n.children.filter((c) => typeof c === "string").join("");

const NOW = Date.parse("2026-12-13T12:00:00Z");
const colors = new Proxy({}, { get: () => "#222222" });

/** One card instance: hooks keep their slots across renders, effects run when their deps change. */
function mountCard(opts: { v2: boolean; os?: "ios" | "android" }) {
  const slots: any[] = [];
  const effects: { deps?: any[]; cleanup?: unknown }[] = [];
  const announced: string[] = [];
  const intervals: number[] = [];
  const cleared: number[] = [];
  let cursor = 0, effectCursor = 0;
  const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const explicit: Record<string, unknown> = {
    element, Fragment: "Fragment",
    useTheme: () => ({ colors }), useT: () => t, useKeptText: () => {},
    useState: (init: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof init === "function" ? init() : init;
      return [slots[i], (v: any) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }]; },
    useRef: (init: any) => { const i = cursor++; return (slots[i] ??= { current: init }); },
    useEffect: (fn: () => unknown, deps?: any[]) => { const i = effectCursor++;
      if (!effects[i] || !same(effects[i].deps, deps)) { (effects[i]?.cleanup as any)?.(); effects[i] = { deps, cleanup: fn() }; } },
    Platform: { OS: opts.os ?? "ios" }, AccessibilityInfo: { announceForAccessibility: (s: string) => announced.push(s) },
    DECISION_QUEUE_V2: opts.v2, NO_EXPIRY: { kind: "none" },
    setInterval: (_fn: unknown, ms: number) => { intervals.push(ms); return intervals.length; }, clearInterval: (id: number) => { cleared.push(id); },
    askedAgainKey, waitingLines, waitingDate, goneKey, blockedKey, useOnlyNo: onlyNoOf, formatDate: (at: string) => at.slice(0, 10),
    approvalExpiry, expiryAnnouncement, expiryLabel, expiryStage, refreshExpiry, approvalActionLabel, answerCounter, ANSWER_MAX_CHARS, approvalAmount, outsideBills, normalizeApprovalDetails, contentCut, isGuessed, mediaIdOf, KeptMediaBox: "KeptMediaBox", isOutside, takenBack, asText, controlTitle, decisionHint, own: (text: string) => ({ own: text }),
    smallCurrency: (n: number) => `$${n}`, timeAgo: () => "5m ago", radii: {},
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }), buttonRow,
    Text: "Text", View: "View", TextInput: "TextInput", Pressable: "Pressable",
    Button: "Button", Icon: "Icon", ApprovalDetailsBlock: "ApprovalDetailsBlock",
  };
  const scope = new Proxy({}, {
    has: (_o, k) => typeof k === "string" && (k in explicit || (!(k in globalThis) && /^[A-Za-z_$][\w$]*$/.test(k))),
    get: (_o, k) => (typeof k === "string" && k in explicit ? explicit[k] : "Stub"),
  });
  const Card = runInNewContext(`(function(scope){ with (scope) { return (${code}); } })`, { Date, Math, Number, String, Array, Object, JSON, Intl })(scope) as (p: any) => El;
  return {
    announced, intervals, cleared,
    /** The card leaves the screen: every effect cleanup runs. */
    unmount: () => { for (const e of effects) (e?.cleanup as any)?.(); },
    draw: (props: Record<string, unknown>) => { cursor = 0; effectCursor = 0; return all(Card({ disabled: false, showActions: true, onOpen: () => {}, ...props })); },
  };
}

const row = (extra: Record<string, unknown> = {}) => ({ id: "a1", status: "PENDING", type: "SPEND", description: "Buy domain", reason: "Buy domain", runId: "r1", createdAt: "2026-12-13T11:00:00Z", amountUsd: null, ...extra });
const labels = (drawn: El[]) => drawn.filter((n) => n.type === "Button").map(textOf);
const texts = (drawn: El[]) => drawn.filter((n) => n.type === "Text").map(textOf);
const actions = { onDecide: () => {}, onAnswer: () => {} };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); setLocale("en", { persist: false }); });
afterEach(() => { vi.useRealTimers(); setLocale("en", { persist: false }); });

describe("Approvals card, flag ON", () => {
  const card = (expiresAt: string | null, status = "PENDING") => {
    const a = row({ status, expiresAt });
    return { approval: a, kind: "decide", expiry: approvalExpiry(a, NOW), ...actions };
  };

  it("active: shows the approximate time left and keeps Approve / Deny", () => {
    const drawn = mountCard({ v2: true }).draw(card(new Date(NOW + 4 * 3_600_000).toISOString()));
    expect(labels(drawn)).toEqual(["Approve", "Deny"]);
    expect(texts(drawn).some((x) => /approximate/i.test(x) && x.includes("in 4h"))).toBe(true);
  });

  it("clock-expired: warns 'probably expired; the server decides' but STILL offers Approve / Deny", () => {
    const drawn = mountCard({ v2: true }).draw(card(new Date(NOW - 60_000).toISOString()));
    expect(labels(drawn)).toEqual(["Approve", "Deny"]);
    const warning = texts(drawn).find((x) => /probably/i.test(x));
    expect(warning).toMatch(/server decides/i);
    expect(texts(drawn)).not.toContain(t("approvals.expired"));
  });

  it("server-EXPIRED: says expired and offers only Open details", () => {
    const drawn = mountCard({ v2: true }).draw(card(new Date(NOW + 3_600_000).toISOString(), "EXPIRED"));
    expect(labels(drawn)).toEqual(["Open details"]);
    expect(texts(drawn)).toContain(t("approvals.expired"));
  });

  it("history distinguishes server expiry without adding controls", () => {
    const drawn = mountCard({ v2: false }).draw({ ...card(null, "EXPIRED"), showActions: false });
    expect(texts(drawn)).toContain(t("approvals.expired"));
    expect(labels(drawn)).toEqual([]);
  });

  it("push preview never labels an expired request as awaiting a decision", () => {
    const drawn = mountCard({ v2: false }).draw({ ...card(null, "EXPIRED"), kind: "open" });
    expect(texts(drawn)).toContain(t("approvals.expired"));
    expect(texts(drawn).join(" ")).not.toContain(t("approvals.awaitingDecision"));
    expect(labels(drawn)).toEqual(["Open details"]);
  });

  it("a clock-expired question keeps its answer field", () => {
    const a = row({ type: "INPUT", expiresAt: new Date(NOW - 1000).toISOString() });
    const drawn = mountCard({ v2: true }).draw({ approval: a, kind: "answer", expiry: approvalExpiry(a, NOW), ...actions });
    expect(drawn.some((n) => n.type === "TextInput")).toBe(true);
    expect(labels(drawn)).toContain("Send answer");
  });

  it("while the card is open the clock ticks on its own (30 s), so the text never freezes", () => {
    const m = mountCard({ v2: true });
    m.draw(card(new Date(NOW + 3_600_000).toISOString()));
    expect(m.intervals).toEqual([30_000]);
  });

  it("removing the card clears its interval (the effect cleanup)", () => {
    const m = mountCard({ v2: true });
    m.draw(card(new Date(NOW + 3_600_000).toISOString()));
    expect(m.cleared).toEqual([]);
    m.unmount();
    expect(m.cleared).toEqual([1]);
  });

  it("the timer effect is keyed on primitives: a new expiry object with the same values keeps the one interval", () => {
    const m = mountCard({ v2: true });
    const at = new Date(NOW + 3_600_000).toISOString();
    m.draw(card(at));
    m.draw(card(at));
    expect(m.intervals).toEqual([30_000]);
    expect(m.cleared).toEqual([]);
  });

  it("once the card is clock-expired the interval stops and is not restarted", () => {
    const m = mountCard({ v2: true });
    const props = card(new Date(NOW + 60_000).toISOString());
    m.draw(props);
    expect(m.intervals).toHaveLength(1);
    vi.setSystemTime(NOW + 120_000);
    m.draw(props);
    expect(m.cleared).toEqual([1]);
    expect(m.intervals).toHaveLength(1);
  });

  it("the card moves to the warning by itself when the time passes under it (active -> clock-expired), still decidable", () => {
    const m = mountCard({ v2: true });
    const props = card(new Date(NOW + 60_000).toISOString());
    expect(texts(m.draw(props)).some((x) => /approximate/i.test(x))).toBe(true);
    vi.setSystemTime(NOW + 120_000);
    const drawn = m.draw(props);
    expect(texts(drawn).some((x) => /probably/i.test(x))).toBe(true);
    expect(labels(drawn)).toEqual(["Approve", "Deny"]);
  });
});

describe("Approvals card, flag OFF (the shipped card)", () => {
  it.each([["a past expiresAt", new Date(NOW - 60_000).toISOString(), "PENDING"], ["server EXPIRED", new Date(NOW + 60_000).toISOString(), "EXPIRED"]])("%s: no expiry text, no timer, no announcement, buttons exactly as before", (_n, expiresAt, status) => {
    const a = row({ expiresAt, status });
    const m = mountCard({ v2: false });
    const drawn = m.draw({ approval: a, kind: "decide", expiry: { kind: "none" }, ...actions });
    expect(labels(drawn)).toEqual(["Approve", "Deny"]);
    expect(texts(drawn).some((x) => /expire|reject|probably/i.test(x))).toBe(false);
    expect(m.intervals).toEqual([]);
    expect(m.announced).toEqual([]);
  });
});

describe("the title of an outside control in Arabic", () => {
  const draw = (a: ReturnType<typeof row>) => { setLocale("ar", { persist: false }); return mountCard({ v2: true }).draw({ approval: a, kind: "decide", expiry: approvalExpiry(a, NOW), ...actions }); };
  it.each([["PAUSE N8N · Shop · Weekly export · run-9", "n8n"], ["PAUSE MAKE · Shop · Weekly export · run-9", "Make"]])("%s: the app's own words, not a foreign text", (description, platform) => {
    const drawn = draw(row({ type: "EXTERNAL_CONTROL", description }));
    expect(drawn.map((n) => n.props.parts).filter(Boolean)).toEqual([[{ own: `${t("approvals.control.PAUSE")} · ${platform}` }]]);
    expect(drawn.some((n) => typeof n.props.text === "string" && n.props.text.includes(platform))).toBe(false);
  });
  it("a title from outside is still drawn as a foreign text", () => {
    expect(draw(row({ description: "إيقاف n8n · 7" })).some((n) => n.props.text === "إيقاف n8n · 7")).toBe(true);
  });
});

describe("VoiceOver announcement (iOS only, once per boundary)", () => {
  const props = (ms: number) => { const a = row({ expiresAt: new Date(NOW + ms).toISOString() }); return { approval: a, kind: "decide", expiry: approvalExpiry(a, NOW), ...actions }; };

  it("first draw: silent; crossing hours -> minutes: one announcement; same stage again: silent", () => {
    const m = mountCard({ v2: true, os: "ios" });
    const p = props(61 * 60_000);
    m.draw(p);
    expect(m.announced).toEqual([]);
    vi.setSystemTime(NOW + 2 * 60_000);
    m.draw(p);
    expect(m.announced).toHaveLength(1);
    expect(m.announced[0]).toMatch(/approximate/i);
    vi.setSystemTime(NOW + 3 * 60_000);
    m.draw(p);
    expect(m.announced).toHaveLength(1);
  });

  it("crossing into 'probably expired' announces the warning once", () => {
    const m = mountCard({ v2: true, os: "ios" });
    const p = props(90_000);
    m.draw(p);
    vi.setSystemTime(NOW + 91_000);
    m.draw(p);
    expect(m.announced).toEqual([t("approvals.expiredProbably")]);
    vi.setSystemTime(NOW + 200_000);
    m.draw(p);
    expect(m.announced).toHaveLength(1);
  });

  it("Android relies on accessibilityLiveRegion: no AccessibilityInfo call", () => {
    const m = mountCard({ v2: true, os: "android" });
    const p = props(90_000);
    const first = m.draw(p);
    vi.setSystemTime(NOW + 91_000);
    m.draw(p);
    expect(m.announced).toEqual([]);
    expect(first.some((n) => n.props.accessibilityLiveRegion === "polite")).toBe(true);
  });

  it("flag off: never announces", () => {
    const m = mountCard({ v2: false, os: "ios" });
    const p = { ...props(90_000), expiry: { kind: "none" } };
    m.draw(p);
    vi.setSystemTime(NOW + 91_000);
    m.draw(p);
    expect(m.announced).toEqual([]);
  });
});
