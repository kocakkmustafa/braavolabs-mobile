import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// EKP-08: the real screens with the real api client, store and texts, from the presses to the requests. The server and
// the phone key are synthetic. Not a device test.
const ui = vi.hoisted(() => ({ push: vi.fn(), phone: null as any, change: null as null | ((s: string) => void), said: [] as string[] }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "Pressable", "ActivityIndicator", "ScrollView", "RefreshControl"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: (_: string, fn: any) => { ui.change = fn; return { remove: () => {} }; } },
  AccessibilityInfo: { announceForAccessibility: (line: string) => { ui.said.push(line); } },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useRouter: () => ({ push: ui.push }), useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: ({ title }: any) => title }));
vi.mock("../components/GlassCard", () => ({ GlassCard: ({ children }: any) => children }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.phone }));

import { OrderedReviewList, OrderedReviewPage, OrderedReviewsNotice } from "../components/OrderedReviews";
import { computerReviewCopy } from "./computerReviewCopy";
import { setLocale, t } from "./i18n";
import { classifyPath } from "./offlineRouting";
import { settleOutcome } from "./orderedReviews";
import { parseReviewView } from "./orderedReviewParse";
import vector from "./ordered-review-v4.fixture.json";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const ID = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
const UNTIL = new Date(Date.now() + 3_600_000).toISOString();
/** As the server makes it: of the value as canonical JSON. */
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const text = (s: string, o: object = {}) => ({ text: s, length: s.length, cut: false, redacted: false, sha256: fingerprint(s), ...o });
const card = (o: object = {}) => ({
  runId: "run1", stepIndex: 1, position: 0, reviewerCount: 2, attempt: 1,
  step: { name: "Send the offer", agentRole: "writer", config: { tone: "short", note: "مرحبا (1)" } }, agent: { systemPrompt: "Write politely", tools: ["email"], model: "m1" },
  companyName: "Acme", inputFrom: ["Research"], input: text("Hello\nworld"), memory: [{ key: "plan", ...text("remember") }],
  models: { mode: null, autoSelection: false, localEngine: false, ownerProviders: [], providers: [{ provider: "P", model: "m1", endpoint: null }] },
  connectors: [{ name: "crm", title: "CRM / sales", description: "Reads contacts", server: "s1", parameters: text("which contact") }], earlierAttempts: [], requester: { userId: "B", name: "Bo" },
  reviewers: [{ userId: "A", name: "Ada", decision: null, at: null }, { userId: "C", name: "Cy", decision: null, at: null }], ...o });
const extra = { runStatus: "WAITING_APPROVAL", state: "waiting", outdated: false, changed: false, myTurn: true, expiresAt: UNTIL };
const fields = (decision: string, o: object = {}) => ({ tenantId: "tenant-A", userId: "A", deviceId: "phone:1", keyId: "key:1", sessionId: "origin", runId: "run1",
  approvalId: "ordered-review:" + ID, actionId: "step:1:0", actionHash: "v1:" + "a".repeat(64), nonce: ID.replace(/-/g, ""), expiresAtMs: Date.parse(UNTIL), decision, ...o });
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const signature = "A".repeat(86);

let view: any, toSign: any, answer: any, list: any, calls: string[], posts: any[], confirm: ReturnType<typeof vi.fn>;
let screen: ReturnType<typeof mountScreen>;
const phone = (o: object = {}) => ({ userId: "A", tenantId: "tenant-A", generation: useAppStore.getState().sessionGeneration, signal: new AbortController().signal,
  enrolled: () => true, active: () => true, handle: () => "h", credential: () => ({ deviceId: "phone:1", keyId: "key:1" }), confirmOrdered: confirm, ...o });

beforeEach(async () => {
  vi.stubEnv("EXPO_PUBLIC_ORDERED_REVIEWS", "1");
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  view = { ...card(), ...extra };
  toSign = { ...card(), challenge: ID, expiresAt: UNTIL, sign: { APPROVED: fields("APPROVED"), REJECTED: fields("REJECTED") } };
  answer = null; calls = []; posts = [];
  list = { more: false, items: [{ runId: "run1", stepIndex: 1, position: 0, reviewerCount: 2, stepName: "Send the offer", pipelineName: "Sales", companyName: "Acme",
    runStatus: "WAITING_APPROVAL", expiresAt: UNTIL, myTurn: true, requester: false }] };
  confirm = vi.fn(async () => signature);
  ui.phone = phone(); ui.push.mockReset(); ui.change = null; ui.said = [];
  const recorded = (d: string) => { view = { ...view, myTurn: false, reviewers: [{ ...view.reviewers[0], decision: d, at: UNTIL }, view.reviewers[1]] }; };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    calls.push(`${init.method ?? "GET"} ${path}`);
    if (path === "/pipelines/ordered-reviews") return list.status ? list : reply(list);
    if (path.endsWith("/view")) return view.status ? view : reply(view);
    if (!path.endsWith("/decide")) return toSign.status ? toSign : reply(toSign);
    const body = JSON.parse(init.body);
    posts.push(body);
    if (answer === "lost") { recorded(body.decision); throw new TypeError("Network request failed"); }
    if (answer === "cut") throw new TypeError("Network request failed");
    if (answer) return answer;
    recorded(body.decision);
    return reply({ success: true, decision: body.decision, closed: false, resumed: false, resumeNeeded: false });
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const open = async (runId = "run1") => { screen = mountScreen(() => createElement(OrderedReviewPage, { runId })); await screen.settle(); };
const press = async (key: string) => { screen.press(t(`orderedReviews.${key}`)); await screen.settle(); };
const shown = () => screen.texts().join("\n");
const says = (key: string) => shown().includes(t(`orderedReviews.${key}`));

const places: [string, (value: object) => object][] = [["input", value => ({ input: value })], ["memory", value => ({ memory: [{ key: "plan", ...value }] })],
    ["parameters", value => ({ connectors: [{ ...card().connectors[0], parameters: value }] })]];

describe("reading", () => {
  it("shows everything the signature covers, cut and hidden values named as such", async () => {
    view = { ...view, input: text("Hello", { length: 9000, cut: true, sha256: "b".repeat(64) }), memory: [{ key: "plan", ...text("remember", { redacted: true, sha256: null }) }] };
    await open();
    for (const part of ["Send the offer", "writer", "Hello", "remember", "Write politely", "email", "crm · s1 · CRM / sales · Reads contacts", "P · m1", '"tone": "short"', '\u200e  "note": "مرحبا (1)"', "Ada", "Cy", "Bo", "b".repeat(64)])
      expect(shown()).toContain(part);
    expect(shown()).toContain(t("orderedReviews.cut", { shown: 5, total: 9000 }));
    expect(says("redacted")).toBe(true);
  });

  const ways: [string, object][] = [["", {}], [" cut as well", { cut: true, length: 9000 }]];
  it.each(places.flatMap(([place, put]) => ways.map(([also, how]) => [place, also, put, how] as const)))(
    "a hidden %s%s is drawn without the fingerprint it names, and read as before", async (_place, _also, put, how) => {
      view = { ...view, ...put(text("Pay [hidden]", { redacted: true, sha256: "b".repeat(64), ...how })) };
      await open();
      expect(shown()).toContain("Pay [hidden]");
      expect(says("redacted")).toBe(true);
      expect(shown()).not.toContain("b".repeat(64));
      // The two open values keep theirs.
      expect(shown().split(t("orderedReviews.fingerprint")).length - 1).toBe(2);
    });

  it("draws signs nobody can see as marks", async () => {
    view = { ...view, input: text("pay‮evil​ now") };
    await open();
    expect(shown()).toContain("[U+202E]");
    expect(shown()).toContain("[U+200B]");
    expect(shown()).not.toContain("‮");
  });

  it("in Arabic no line of the app's own words is called turned", async () => {
    setLocale("ar", { persist: false });
    view = { ...view, step: { ...view.step, config: { tone: "short" } }, attempt: 2, earlierAttempts: [{ tools: [{ name: "email", status: "SUCCESS" }], endedAt: UNTIL }] };
    await open();
    for (const part of ["Ada", "Bo", "Send the offer", "writer", "Research"]) expect(shown()).toContain(part);
    expect(shown()).not.toContain(computerReviewCopy("order"));
    screen.unmount();
    view = { ...view, requester: { userId: "B", name: "سارة 12 Ltd" } };
    await open();
    expect(shown().split(computerReviewCopy("order"))).toHaveLength(2);
  });

  it("marks them in names and labels too", async () => {
    const odd = "a‮b";
    view = { ...view, companyName: odd, step: { ...view.step, name: odd, agentRole: odd }, inputFrom: [odd], memory: [{ key: odd, ...text("remember") }], requester: { userId: "B", name: odd } };
    await open();
    expect(shown()).not.toContain("‮");
    expect(shown().split("[U+202E]").length - 1).toBeGreaterThanOrEqual(6);
  });

  it("a line break in a reviewer's name cannot draw a reviewer of its own", async () => {
    view = { ...view, reviewers: [{ ...view.reviewers[0], name: "Ada\n2. Cy" }, ...view.reviewers.slice(1)] };
    await open();
    expect(shown()).toContain("1. Ada⁦↵⁩2. Cy");
  });

  it("shows a tool's parameters and whose keys pay, gives a hidden value no fingerprint, and says when an ended review shows something else", async () => {
    view = { ...view, models: { ...view.models, ownerProviders: ["ANTHROPIC"] }, input: text("Hello", { redacted: true, sha256: null }), memory: [],
      connectors: [{ ...view.connectors[0], parameters: text("which contact", { sha256: "e".repeat(64) }) }] };
    await open();
    expect(shown()).toContain("which contact");
    expect(shown()).toContain("CRM / sales");
    expect(shown()).toContain(`${t("orderedReviews.modelsOwner")} ANTHROPIC`);
    expect(shown().split(t("orderedReviews.fingerprint")).length - 1).toBe(1);
    expect(says("changed")).toBe(false);
    screen.unmount();
    view = { ...card(), ...extra, state: "used", myTurn: false, changed: true };
    await open();
    expect(says("changed")).toBe(true);
  });

  it("never draws one session's card for the next one", async () => {
    await open();
    expect(shown()).toContain("Send the offer");
    view = { status: 500, ok: false, headers: new Headers(), json: () => new Promise(() => {}), text: () => new Promise(() => {}) };
    useAppStore.getState().setAuth("session-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    await screen.settle();
    expect(shown()).not.toContain("Send the offer");
  });

  it("shows no card when a part is missing, and says so when the review is not theirs", async () => {
    const { models: _m, ...rest } = view;
    view = rest;
    await open();
    expect(says("loadError")).toBe(true);
    expect(shown()).not.toContain("Send the offer");
    view = reply({ error: "Not found" }, 404);
    screen.press(t("common.retry")); await screen.settle();
    expect(says("unavailable")).toBe(true);
  });

  it("never puts an id from a link into another route", async () => {
    await open("run1/../../billing");
    expect(says("unavailable")).toBe(true);
    expect(calls).toEqual([]);
  });

  it("keeps nothing in the background and reads again on the way back", async () => {
    await open();
    ui.change!("inactive");
    expect(shown()).toContain("Send the offer"); // The face prompt makes the app inactive; the text stays.
    ui.change!("background");
    expect(shown()).not.toContain("Send the offer");
    ui.change!("active"); await screen.settle();
    expect(shown()).toContain("Send the offer");
    expect(calls).toHaveLength(2);
  });
});

describe("signing", () => {
  it("offers nothing to sign without the key of this phone, or when it is not their turn", async () => {
    for (const none of [null, phone({ enrolled: () => false }), phone({ confirmOrdered: undefined }), phone({ userId: "other" })]) {
      ui.phone = none;
      await open();
      expect(says("keyNeeded")).toBe(true);
      expect(screen.button(t("orderedReviews.approve"))).toBeUndefined();
      screen.unmount();
    }
    ui.phone = phone();
    for (const o of [{ myTurn: false }, { outdated: true }, { state: "expired" }]) {
      view = { ...card(), ...extra, ...o };
      await open();
      expect(screen.button(t("orderedReviews.approve"))).toBeUndefined();
      expect(says("keyNeeded")).toBe(false);
      screen.unmount();
    }
  });

  it.each([["approve", "APPROVED"], ["reject", "REJECTED"]])("%s: signs the exact input once and sends the envelope once", async (button, decision) => {
    await open();
    await press(button);
    const f = fields(decision);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toBe(JSON.stringify(["braavo.signed-approval", 1, "ES256", ...Object.values(f)]));
    expect(posts).toEqual([{ stepIndex: 1, position: 0, challenge: ID, decision,
      envelope: { protocol: "braavo.signed-approval", version: 1, algorithm: "ES256", payload: f, signature } }]);
    expect(calls).toEqual(["GET /pipelines/ordered-reviews/run1/view", "GET /pipelines/ordered-reviews/run1?deviceId=phone%3A1&keyId=key%3A1",
      "POST /pipelines/ordered-reviews/run1/decide", "GET /pipelines/ordered-reviews/run1/view"]);
    expect(says("signed")).toBe(true);
    expect(screen.button(t("orderedReviews.approve"))).toBeUndefined();
  });

  it("two presses in one frame ask for one signature", async () => {
    await open();
    const { onPress } = screen.button(t("orderedReviews.approve"))!.props;
    onPress(); onPress();
    await screen.settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(posts).toHaveLength(1);
  });

  it.each([
    ["another input", () => { toSign.input = text("Hello\nworlds"); }], ["another fingerprint", () => { toSign.input = text("Hello\nworld", { sha256: "c".repeat(64) }); }],
    ["another model", () => { toSign.models = { ...toSign.models, autoSelection: true }; }], ["another attempt", () => { toSign.attempt = 2; }],
    ["another tenant", () => { toSign.sign.APPROVED.tenantId = "other"; }], ["another person", () => { toSign.sign.APPROVED.userId = "other"; }],
    ["another key", () => { toSign.sign.APPROVED.keyId = "key:2"; }], ["another run", () => { toSign.sign.APPROVED.runId = "run2"; }],
    ["another challenge", () => { toSign.sign.APPROVED.approvalId = "ordered-review:" + ID.replace("4", "5"); }], ["another step", () => { toSign.sign.APPROVED.actionId = "step:2:0"; }],
    ["another nonce", () => { toSign.sign.APPROVED.nonce = "d".repeat(32); }], ["the other choice", () => { toSign.sign.APPROVED.decision = "REJECTED"; }],
    ["another end", () => { toSign.sign.APPROVED.expiresAtMs += 1; }], ["a field too many", () => { toSign.sign.APPROVED.note = "x"; }],
    ["a review that has ended", () => { toSign.expiresAt = new Date(1_790_000_000_000).toISOString(); toSign.sign.APPROVED.expiresAtMs = 1_790_000_000_000; }],
    ["no card", () => { toSign = reply({ error: "Not found" }, 404); }],
  ])("asks for no signature when the server offers %s", async (_what, change) => {
    await open();
    change();
    await press("approve");
    expect(confirm).not.toHaveBeenCalled();
    expect(posts).toEqual([]);
    expect(says("signFailed")).toBe(true);
  });

  const offer = (o: object) => { view = { ...view, ...o }; toSign = { ...toSign, ...o }; };
  it.each(places)("asks for no yes when the %s on the screen is not what its fingerprint names; a no goes out", async (_part, put) => {
    offer(put(text("Pay 10", { sha256: fingerprint("Pay 1000") })));
    await open();
    await press("approve");
    expect(confirm).not.toHaveBeenCalled();
    expect(says("signUnproven")).toBe(true);
    await press("approve"); // Answered at once, without a request: said again all the same.
    expect(ui.said).toEqual([1, 2].map(() => t("orderedReviews.signUnproven")));
    await press("reject");
    expect(posts.map(p => p.decision)).toEqual(["REJECTED"]);
  });
  it.each(places)("asks for no yes when a hidden %s names a fingerprint, even the one of what is on the screen; a no goes out", async (_part, put) => {
    for (const how of [{ sha256: "b".repeat(64) }, {}, { cut: true, length: 9000 }]) {
      offer(put(text("Pay [hidden]", { redacted: true, ...how })));
      await open();
      await press("approve");
      expect(says("signUnproven")).toBe(true);
      screen.unmount();
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(calls.every(call => call.endsWith("/view"))).toBe(true);
    await open();
    await press("reject");
    expect(posts.map(p => p.decision)).toEqual(["REJECTED"]);
  });
  it.each([
    ["an object, whatever the order of its keys", JSON.stringify({ to: "Bo", sum: 1.5, tags: ["b", { z: 1, a: null }] }, null, 2), { sum: 1.5, tags: ["b", { a: null, z: 1 }], to: "Bo" }],
    ["nothing", "null", null], ["a number", "7", 7], ["words that look like a number", "7", "7"], ["words of every kind", "Grüße\n„Ayşe“ 🙂 مرحبا", "Grüße\n„Ayşe“ 🙂 مرحبا"], ["an empty text", "", ""],
  ])("a yes is possible for %s", async (_what, shownText, value) => {
    offer({ input: text(shownText, { sha256: fingerprint(value) }) });
    await open(); await press("approve");
    expect(posts).toHaveLength(1);
  });
  it.each([["cut", { cut: true, length: 9000 }], ["hidden in part", { redacted: true, sha256: null }], ["hidden and cut", { redacted: true, sha256: null, cut: true, length: 9000 }]])("a value that is %s says so on the screen and holds up no yes", async (_what, how) => {
    offer({ input: text("Hello", { sha256: "b".repeat(64), ...how }) });
    await open(); await press("approve");
    expect(posts).toHaveLength(1);
  });

  /** The platform's own card with its text, offered to this phone's key. */
  const signed = (actionHash = "v1:" + vector.actionHash, signedText: unknown = vector.card.signedText) => {
    const { signedText: _text, ...rest } = vector.card, on = { runId: "run-1", actionHash };
    view = { ...rest, ...extra, reviewers: [{ ...rest.reviewers[0], userId: "A" }] };
    toSign = { ...rest, reviewers: view.reviewers, signedText, challenge: ID, expiresAt: UNTIL, sign: { APPROVED: fields("APPROVED", on), REJECTED: fields("REJECTED", on) } };
    return open("run-1");
  };
  it("a yes for the platform's own card: the hash this phone computes from the text is the one it signs", async () => {
    await signed();
    for (const part of ["açık", "https://ai.example.invalid", "Notes / sales", "com.example.app"]) expect(shown()).toContain(part);
    await press("approve");
    expect(posts).toHaveLength(1);
    expect(posts[0].envelope.payload.actionHash).toBe("v1:" + vector.actionHash);
    expect(says("signed")).toBe(true);
  });
  it.each([
    ["another hash", "v1:" + "a".repeat(64), undefined],
    ["another text", undefined, { version: 4, text: vector.card.signedText.text.replace('"Acme"', '"Acne"') }],
    ["a text in a form this app does not know", undefined, { ...vector.card.signedText, version: 5 }],
  ])("asks for no yes with %s and says so; a no goes out", async (_what, hash, text) => {
    await signed(hash, text);
    await press("approve");
    expect(confirm).not.toHaveBeenCalled();
    expect(ui.said).toEqual([t("orderedReviews.signUnproven")]);
    await press("reject");
    expect(posts.map(p => p.decision)).toEqual(["REJECTED"]);
  });
  it.each([["does not know the text", undefined], ["has none for this review", null]])("signs as before when the server %s", async (_what, none) => {
    await signed("v1:" + "a".repeat(64), null);
    toSign.signedText = none;
    await press("approve");
    expect(posts).toHaveLength(1);
  });
  it("names tools of every shape, because the signature covers them", async () => {
    view = { ...view, agent: { ...view.agent, tools: ["email", { name: "pay" }] } };
    await open();
    expect(shown()).toContain('{"name":"pay"}');
    screen.unmount();
    view = { ...view, agent: { ...view.agent, tools: { allow: "all" } } };
    await open();
    expect(shown()).toContain('{"allow":"all"}');
  });

  it("says each result aloud, a repeated one again, and once each", async () => {
    const line = (key: string) => t(`orderedReviews.${key}`);
    confirm.mockRejectedValueOnce(Error("Unavailable")).mockRejectedValueOnce(Error("Unavailable"));
    await open();
    expect(ui.said).toEqual([]);
    await press("approve"); await press("approve");
    expect(ui.said).toEqual([line("signFailed"), line("signFailed")]);
    await press("approve");
    expect(ui.said.slice(2)).toEqual([line("signed")]);
    // Android would say it a second time.
    const said = screen.all().find(n => n.type === "Text" && n.children.includes(line("signed")))!;
    expect(said.props.accessibilityLiveRegion).toBeUndefined();
    expect(said.props.accessibilityRole).toBeUndefined();
    screen.unmount(); ui.said = [];
    view = reply({ error: "Unavailable" }, 500);
    await open();
    expect(ui.said).toEqual([line("loadError")]);
  });

  it("sends nothing when the person cancels the prompt or the key is replaced meanwhile", async () => {
    confirm.mockRejectedValueOnce(Error("Unavailable"));
    await open(); await press("approve");
    expect(says("signFailed")).toBe(true);
    let key = "key:1";
    ui.phone = phone({ credential: () => ({ deviceId: "phone:1", keyId: key }) });
    confirm.mockImplementationOnce(async () => { key = "key:2"; return signature; });
    await press("approve");
    expect(posts).toEqual([]);
    expect(says("signFailed")).toBe(true);
  });

  it("keeps a lost answer apart from a refusal, never sends twice, and lets the next read decide", async () => {
    answer = "lost";
    await open(); await press("approve");
    expect(posts).toHaveLength(1);
    expect(says("signed")).toBe(true); // The fresh card shows the signature.
    for (const [next, said] of [["cut", "signUnknown"], [reply({ error: "Forbidden" }, 403), "signFailed"], [reply({ error: "Unavailable" }, 409), "signUnknown"]] as const) {
      screen.unmount();
      view = { ...card(), ...extra }; answer = next; posts = [];
      await open(); await press("approve");
      expect(posts).toHaveLength(1);
      expect(says(said)).toBe(true);
    }
  });

  it("OTO-02: a review without an end shows no date, not even that of the signature, and after a 409 the person signs again", async () => {
    view = { ...view, expiresAt: null }; list.items[0].expiresAt = null; answer = reply({ error: "Unavailable" }, 409);
    await open();
    const until = t("orderedReviews.openUntil", { time: "" }).trim();
    expect(shown()).not.toContain(until);
    await press("approve");
    expect(posts).toHaveLength(1);
    expect(shown()).not.toContain(until);
    const cards = confirm.mock.calls.length;
    await press("approve");
    expect(posts).toHaveLength(2);
    expect(confirm.mock.calls).toHaveLength(cards + 1); // a signature of its own, for the card read again
    screen.unmount();
    screen = mountScreen(() => createElement(OrderedReviewList)); await screen.settle();
    expect(shown()).toContain("Acme · Sales");
    expect(shown()).not.toContain(until);
  });

  it.each([["RUN_BUDGET_NO_ROOM", "noRoom"], ["RUN_BUDGET_UNREADABLE", "unreadable"]] as const)("OTO-02: %s on the last signature: said, still open, sent once", async (code, key) => {
    answer = reply({ error: "x", code }, 409);
    await open(); await press("approve");
    expect(posts).toHaveLength(1);
    expect(shown()).toContain(t(`approvals.waiting.${key}`));
    expect(says("signUnknown")).toBe(false);
    expect(screen.button(t("orderedReviews.approve"))).toBeDefined();
  });

  it("settles a lost answer with a later card when the first one fails, and drops it when the person is asked again", async () => {
    answer = "lost";
    await open();
    const { onPress } = screen.button(t("orderedReviews.approve"))!.props;
    confirm.mockImplementationOnce(async () => { queueMicrotask(() => { fail = true; }); return signature; });
    let fail = false;
    const inner = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: any) => fail && String(url).endsWith("/view") ? reply({ error: "x" }, 500) : inner(url, init));
    onPress(); await screen.settle();
    expect(says("signUnknown")).toBe(true);
    fail = false;
    screen.press(t("common.retry")); await screen.settle();
    expect(says("signed")).toBe(true);
    view = { ...card({ attempt: 2 }), ...extra };
    ui.change!("active"); await screen.settle();
    for (const key of ["signed", "signUnknown", "signFailed"]) expect(says(key)).toBe(false);
  });

  it("does not take another attempt, person or choice for this signature", () => {
    const before = parseReviewView({ ...card(), ...extra });
    const signed = [{ userId: "A", name: "Ada", decision: "APPROVED", at: UNTIL }, card().reviewers[1]];
    const now = (o: object) => parseReviewView({ ...card(), ...extra, reviewers: signed, ...o });
    expect(settleOutcome("unknown", "APPROVED", before, now({}))).toBe("signed");
    expect(settleOutcome("unknown", "REJECTED", before, now({}))).toBe("unknown");
    expect(settleOutcome("unknown", "APPROVED", before, now({ attempt: 2 }))).toBeNull();
    expect(settleOutcome("unknown", "APPROVED", before, now({ stepIndex: 2 }))).toBeNull();
    expect(settleOutcome("signed", "APPROVED", before, now({ attempt: 2 }))).toBeNull();
    expect(settleOutcome("failed", "APPROVED", before, now({ attempt: 2 }))).toBe("failed");
    expect(settleOutcome("orderedReviews.signUnproven", "APPROVED", before, now({ attempt: 2 }))).toBe("orderedReviews.signUnproven");
    expect(settleOutcome("unknown", "APPROVED", before, now({ reviewers: [{ ...signed[0], userId: "Z" }, signed[1]] }))).toBe("unknown");
    expect(settleOutcome("failed", "APPROVED", before, now({}))).toBe("failed");
  });
});

describe("the list and the way in", () => {
  it("lists what waits and opens it", async () => {
    list.items[0] = { ...list.items[0], runStatus: "PAUSED", requester: true };
    screen = mountScreen(() => createElement(OrderedReviewList)); await screen.settle();
    expect(shown()).toContain("Acme · Sales");
    expect(says("yourTurn")).toBe(true);
    // The label replaces what is drawn inside for a screen reader, so it says all of it.
    const row = screen.all().find(n => String(n.props.accessibilityLabel).startsWith("Send the offer"))!;
    for (const part of [t("orderedReviews.progress", { done: 0, total: 2 }), t("orderedReviews.paused"), t("orderedReviews.youAnswer"), t("orderedReviews.yourTurn")])
      expect(row.props.accessibilityLabel).toContain(part);
    screen.press(row.props.accessibilityLabel);
    expect(ui.push).toHaveBeenCalledWith({ pathname: "/reviews/[runId]", params: { runId: "run1" } });
  });

  it("says a character nobody can see in the label of a row, as it is drawn", async () => {
    list.items[0] = { ...list.items[0], stepName: "Send​ it" };
    screen = mountScreen(() => createElement(OrderedReviewList)); await screen.settle();
    const row = screen.all().find(n => String(n.props.accessibilityLabel).startsWith("Send"))!;
    expect(row.props.accessibilityLabel).toContain(t("exact.sign", { code: "U+200B" }));
    expect(row.props.accessibilityLabel).not.toContain("​");
  });

  it("an empty list and a failed one are told apart", async () => {
    list = reply({ error: "x" }, 500);
    screen = mountScreen(() => createElement(OrderedReviewList)); await screen.settle();
    expect(says("loadError")).toBe(true);
    expect(says("empty")).toBe(false);
    list = { items: [], more: false };
    screen.press(t("common.retry")); await screen.settle();
    expect(says("empty")).toBe(true);
  });

  it("the notice names only this run's review and is silent when nothing waits", async () => {
    screen = mountScreen(() => createElement(OrderedReviewsNotice, { runId: "run1" })); await screen.settle();
    screen.press(`${t("orderedReviews.title")} · ${t("orderedReviews.yourTurn")}`);
    expect(ui.push).toHaveBeenCalledWith({ pathname: "/reviews/[runId]", params: { runId: "run1" } });
    screen.unmount();
    screen = mountScreen(() => createElement(OrderedReviewsNotice, { runId: "run2" })); await screen.settle();
    expect(screen.all()).toEqual([]);
  });

  it("OFF: draws nothing and asks for nothing", async () => {
    for (const off of ["", "0", "true"]) {
      vi.stubEnv("EXPO_PUBLIC_ORDERED_REVIEWS", off);
      screen = mountScreen(() => createElement(OrderedReviewsNotice, {})); await screen.settle();
      expect(screen.all()).toEqual([]);
      screen.unmount();
    }
    expect(calls).toEqual([]);
  });

  it("both routes and both ways in stand behind the switch", () => {
    const source = (f: string) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
    for (const f of ["app/reviews/index.tsx", "app/reviews/[runId].tsx"]) expect(source(f)).toMatch(/orderedReviewsEnabled\(\)/);
    expect(source("app/runs/[id].tsx")).toContain("<OrderedReviewsNotice runId={run.id} />");
    expect(source("app/(tabs)/approvals.tsx")).toContain("<OrderedReviewsNotice key={sessionGeneration} />");
    // A signature may start an agent, so it is held back while AI requests are blocked; reading is not.
    expect(classifyPath("/pipelines/ordered-reviews/run1/decide", "POST", true)).toBe("server-run");
    expect(classifyPath("/pipelines/ordered-reviews/run1/view", "GET", false)).toBe("infra");
  });
});
