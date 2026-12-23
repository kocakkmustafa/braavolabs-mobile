import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComputerReview } from "../components/ComputerReview";
import { api } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { parseComputerReview, splitReview } from "./computerReview";
import { computerReviewCopy, KEYS } from "./computerReviewCopy";
import { EXECUTION_TOOL } from "./executionResult";
import { SUPPORTED_LOCALES } from "./localeRegistry";
import { submitReview } from "./pairedDecision";
import { readPairedChange } from "./pairedReview";
import { hidden, reordered, scrollWays, visible } from "./visibleText";

const lang = vi.hoisted(() => ({ now: "en" }));
vi.mock("react-native", () => ({ Text: "Text", View: "View", Platform: { OS: "ios" } }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { warning: "mark" } }) }));
vi.mock("./i18n", async original => ({ ...await original<typeof import("./i18n")>(), getLocale: () => lang.now }));

const target = { appName: "Notes", windowId: 3, windowTitle: "Shopping list", field: { role: "text area", label: "Note" } };
const review = (over: object = {}) => ({ kind: "computer.input.v1", app: "com.apple.Notes", op: "type", value: "Milk\nBread", x: null, y: null, target, ...over });
const scroll = (over: object = {}) => review({ op: "scroll", value: "0,-300", x: 12, y: 34, target: { ...target, field: null }, ...over });

describe("the exact text", () => {
  it("marks what cannot be seen and leaves out nothing", () => {
    const show = (value: string) => visible(value).map(p => (p.mark ? `<${p.text}>` : p.text)).join("");
    expect(show("a b")).toBe("a b");
    expect(show("a\nb\r\n\tc ")).toBe("a<↵>\nb<[U+000D]><↵>\n<⇥>c<␣>");
    expect(show("a  b\n c")).toBe("a<␣><␣>b<↵>\n<␣>c");
    expect(show("pay‮001​ \u{e0041}")).toBe("pay<[U+202E]>001<[U+200B]><[U+00A0]><[U+E0041]>");
    expect(show("\ud800x")).toBe("<[U+D800]>x");
    expect(show("a\uf728\uf702b\ufdd0\uffff\u{f0000}\u{10fffd}\u{1ffff}")).toBe("a<[U+F728]><[U+F702]>b<[U+FDD0]><[U+FFFF]><[U+F0000]><[U+10FFFD]><[U+1FFFF]>");
    expect(show("مرحبا 👍 日本")).toBe("مرحبا 👍 日本");
  });
  it("keeps a name on one line and shows a pile of signs drawn over a letter", () => {
    expect(visible("Bank\nField: Search", true)).toEqual([{ text: "Bank", mark: false }, { text: "↵", mark: true }, { text: "Field: Search", mark: false }]);
    expect(visible("e\u0301\u0323x").every(p => !p.mark)).toBe(true);
    expect(visible("e\u0301\u0323\u0301\u0301x").filter(p => p.mark).map(p => p.text)).toEqual(["[U+0301]", "[U+0301]"]);
    expect(hidden(0xfffc)).toBe(true);
  });
  it("knows a text that is read in another order than it is typed", () => {
    for (const both of ["100\u05d0200", "pay \u0645\u0631", "\u0661\u0645", "\u05d0日本\u05d1", "\u05d0 क \u05d1", "\u05d0１２\u05d1"]) expect(reordered(both), both).toBe(true);
    for (const one of ["pay 100", "\u0645\u0631\u062d\u0628\u0627", "\u0645\u0631, \u0628\u0627!\n", "日本 5", ""]) expect(reordered(one), one).toBe(false);
  });
  it("knows every character that has no picture of its own", () => {
    const blank = /[\p{Cc}\p{Zs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Cs}\p{Co}\p{Noncharacter_Code_Point}]/u;
    const missed: string[] = [];
    for (let code = 0; code <= 0x10ffff; code++) {
      if (code !== 32 && !hidden(code) && blank.test(String.fromCodePoint(code))) missed.push(code.toString(16));
    }
    expect(missed).toEqual([]);
  });
  it("says a scroll in words, or shows the value", () => {
    expect(scrollWays("0,-300")).toEqual([{ way: "up", by: 300 }]);
    expect(scrollWays("-5,20")).toEqual([{ way: "down", by: 20 }, { way: "left", by: 5 }]);
    for (const value of ["0,0", "1", "1,2,3", "1e3,0", ""]) expect(scrollWays(value)).toBeNull();
  });
});

describe("the review", () => {
  it("is read only in its exact shape", () => {
    expect(parseComputerReview(review())).toEqual({ app: "com.apple.Notes", op: "type", value: "Milk\nBread", x: null, y: null, target });
    expect(parseComputerReview(review({ op: "key", value: "cmd+s", target: { ...target, field: null } }))).not.toBeNull();
    expect(parseComputerReview(scroll())).not.toBeNull();
    for (const bad of [null, [], "x", {}, review({ kind: "computer.input.v2" }), review({ cut: true }), review({ op: "click" }), review({ op: "shell" }),
      review({ value: "" }), review({ value: 1 }), review({ app: "" }), review({ x: 1, y: 1 }), review({ target: null }),
      review({ target: { ...target, field: null } }), review({ target: { ...target, more: 1 } }), review({ target: { ...target, windowId: 0 } }),
      review({ target: { ...target, windowTitle: null } }), review({ target: { ...target, field: { role: "", label: "Note" } } }),
      review({ target: { ...target, field: { role: "text area" } } }), scroll({ y: null }), scroll({ x: 1.5 }), scroll({ target })]) {
      expect(parseComputerReview(bad), JSON.stringify(bad)).toBeNull();
    }
  });
  it("says whether the input stays in the background, and knows no other word for it", () => {
    expect(parseComputerReview(review({ target: { ...target, background: true } }))?.target).toEqual({ ...target, background: true });
    expect(parseComputerReview(review())?.target).not.toHaveProperty("background");
    for (const background of [false, null, undefined, "true", 1]) expect(parseComputerReview(review({ target: { ...target, background } })), String(background)).toBeNull();
  });
  it("is told apart from a grant that has none", () => {
    expect(splitReview({ op: "execute" })).toEqual({ grant: { op: "execute" }, review: undefined });
    expect(splitReview({ op: "execute", review: undefined })).toEqual({ grant: { op: "execute" }, review: null });
  });
});

type Node = { type: unknown; props: { children?: unknown; numberOfLines?: number; style?: { color?: string; writingDirection?: string } } };
const nodes = (n: unknown): Node[] => (Array.isArray(n) ? n.flatMap(nodes) : n && typeof n === "object" ? [n as Node, ...nodes((n as Node).props.children)] : []);
const words = (n: unknown): string => (Array.isArray(n) ? n.map(words).join("") : typeof n === "string" ? n : n && typeof n === "object" ? words((n as Node).props.children) : "");
const bare = (n: unknown) => words(n).replace(/[⁦⁩\u200e]/g, "");

describe("the screen", () => {
  afterEach(() => { lang.now = "en"; });
  const draw = (input: unknown) => ComputerReview({ review: parseComputerReview(input)! });
  it("shows the whole text, the app, the window and the field", () => {
    const long = "word ".repeat(1600) + "end";
    const tree = draw(review({ value: long }));
    const text = bare(tree);
    for (const part of ["Your computer will type this text", long, "Notes", "Shopping list", "Note", "text area"]) expect(text).toContain(part);
    expect(nodes(tree).every(n => n.props.numberOfLines === undefined)).toBe(true);
    expect(text).not.toContain(computerReviewCopy("marks"));
  });
  it("marks a line end and says what the marks are", () => {
    const tree = draw(review());
    expect(nodes(tree).filter(n => n.props.style?.color === "mark").map(bare)).toEqual(["↵"]);
    expect(bare(tree)).toContain(computerReviewCopy("marks"));
  });
  it("marks direction signs in the names too, so none turns the words around it", () => {
    const tree = draw(review({ target: { ...target, windowTitle: "bank‮⁩", field: { role: "text area", label: "⁧x" } } }));
    expect(words(tree)).not.toMatch(/[‪-‮⁧⁨]/);
    expect(bare(tree)).toContain("bank[U+202E][U+2069]");
    expect(bare(tree)).toContain("[U+2067]x");
  });
  it("shows a text whose letters run both ways a second time, in the order it is typed", () => {
    const tree = draw(review({ value: "100\u05d0200\nb" }));
    expect(words(tree)).toContain("\u202d100\u05d0200\u202c");
    // Android: every line of it starts with a left-to-right sign, also after a mark in Hebrew text.
    expect(words(draw(review({ value: "\u05d01\t2\n\u05d1" })))).toMatch(/\u200e\u202d\u05d01\u202c⁦[^⁩]+⁩\u202d2\u202c⁦↵⁩\n\u200e\u202d\u05d1\u202c/);
    expect(bare(tree)).toContain(computerReviewCopy("order"));
    expect(bare(draw(review()))).not.toContain(computerReviewCopy("order"));
  });
  it("says that it stays in the background, and only then", () => {
    expect(bare(draw(review({ target: { ...target, background: true } })))).toContain(computerReviewCopy("behind"));
    expect(bare(draw(review()))).not.toContain(computerReviewCopy("mode"));
  });
  it("shows the identifier of the app beside its name", () => {
    expect(bare(draw(review()))).toContain("com.apple.Notes");
  });
  it("says so when a window or a field has no name", () => {
    const tree = bare(draw(review({ op: "key", value: "cmd+s", target: { appName: "", windowId: 3, windowTitle: "", field: null } })));
    for (const part of ["cmd+s", "com.apple.Notes", computerReviewCopy("noTitle"), computerReviewCopy("noField")]) expect(tree).toContain(part);
  });
  it.each([...SUPPORTED_LOCALES])("is complete in %s", locale => {
    lang.now = locale;
    const text = bare(draw(scroll({ value: "7,-300" })));
    expect(text).toContain("300");
    expect(text).toContain("12, 34");
    const all = KEYS.map(k => computerReviewCopy(k));
    expect(all.every(v => v.trim())).toBe(true);
    for (const way of ["down", "up", "right", "left"] as const) expect(computerReviewCopy(way, 41)).toMatch(/41/);
    if (locale !== "en") {
      lang.now = "en";
      expect(all.filter((v, i) => v === computerReviewCopy(KEYS[i])).length).toBeLessThan(4); // "Text", "App" are the same word in some
    }
  });
});

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const id = "p16_" + uuid(1), handle = "b".repeat(64), runId = "pex_" + uuid(2);
const owner = { userId: "u1", tenantId: "t1", generation: 3, token: "synthetic" };
const recipient = { approvalId: id, runId, pipelineId: "p1", companyId: "c1" };
const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
const sort = (v: any): any => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v);
const effect = { effectId: uuid(3), effectHash: "c".repeat(64), assignmentId: uuid(4), computerId: uuid(5), runId: "run_1", stepId: "s1", attemptMs: 5, sessionId: uuid(6) };
async function answer(shown: unknown) {
  const input = { op: "execute", localTaskId: uuid(4), localActionId: uuid(1), relaySessionId: "s", effect, ...(shown === undefined ? {} : { review: shown }) };
  const action = { toolName: EXECUTION_TOOL, amountUsd: null, input };
  return { companyId: "c1", pipelineId: "p1", surface: "desktop", action, fields: { userId: "u1", tenantId: "t1", sessionId: "s", deviceId: "d", keyId: "k", approvalId: id, runId, actionId: uuid(1),
    actionHash: "v1:" + await digest(JSON.stringify(sort({ ...action, runId, tenantId: "t1", type: "SPEND", v: 1 }))), expiresAtMs: Date.now() + 60_000, nonce: "a".repeat(32) } };
}
describe("the phone link", () => {
  const send = vi.fn<typeof fetch>();
  let phone: PhoneSession;
  beforeEach(() => {
    send.mockReset();
    vi.stubGlobal("fetch", send);
    phone = { credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3, active: () => true, enrolled: () => true,
      signal: new AbortController().signal, handle: () => handle, confirmDecision: async () => "A".repeat(86) } as unknown as PhoneSession;
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const read = async (value: unknown) => {
    for (const reply of [recipient, value, recipient]) send.mockResolvedValueOnce(Response.json(reply));
    return readPairedChange(id, owner, api, phone, () => true, digest);
  };
  it("hands over the review of the signed bytes, and tells the server that it is shown", async () => {
    const change = await read(await answer(review()));
    expect(change?.computer).toEqual(parseComputerReview(review()));
    expect(change?.execution).toEqual(effect);
    expect(JSON.parse(change!.text).input).toMatchObject({ effect });
    expect(change!.text).not.toContain("Bread");
    expect(new Headers(send.mock.calls[1][1]!.headers).get("X-Braavo-Shows")).toBe("computer.input.v1, computer.command.v1");
  });
  it("shows a grant without a review as before", async () => {
    const change = await read(await answer(undefined));
    expect(change).toMatchObject({ execution: effect, computer: null });
  });
  it.each([["an unknown one", review({ kind: "computer.input.v2" })], ["one with a part it does not know", review({ cut: 5 })], ["an empty one", null]])("shows nothing to approve for %s", async (_name, shown) => {
    expect(await read(await answer(shown))).toBeNull();
  });
  it("refuses another text than the signed one", async () => {
    const value = await answer(review());
    (value.action.input as { review?: unknown }).review = review({ value: "Milk\nBeer" });
    expect(await read(value)).toBeNull();
  });
  it("says with the decision that this version shows it", async () => {
    const { fields } = await answer(review());
    send.mockResolvedValueOnce(Response.json({ success: false }));
    await submitReview(id, "APPROVED", owner, phone, () => true, async () => fields as never);
    expect(new Headers(send.mock.calls[0][1]!.headers).get("X-Braavo-Shows")).toBe("computer.input.v1, computer.command.v1");
  });
});
