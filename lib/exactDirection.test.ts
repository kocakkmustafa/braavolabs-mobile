import { beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "../components/Button";
import { ComputerReview } from "../components/ComputerReview";
import { around, between, ExactLine, ExactText, own } from "../components/ExactText";
import { SealedCompanionCard } from "../components/SealedCompanionCard";
import { drawnLines, reordersLine } from "./bidi";
import { computerReviewCopy } from "./computerReviewCopy";
import { brief, exactPieces, named } from "./exactText";
import { reordered } from "./visibleText";

// KOD-02, look of 2026-12-24: Android in Arabic drew "}" for a line that is only "{". Android ignores writingDirection and
// takes a line's direction from its first strong sign; a line without one follows the layout and its brackets are mirrored.

const os = vi.hoisted(() => ({ now: "android", rtl: true, scale: 1, width: 390 }));
vi.mock("react-native", () => ({
  Text: "Text", View: "View", Pressable: "Pressable", ActivityIndicator: "ActivityIndicator",
  Platform: { get OS() { return os.now; } }, I18nManager: { get isRTL() { return os.rtl; } },
  useWindowDimensions: () => ({ fontScale: os.scale, width: os.width }),
}));
vi.mock("expo-haptics", () => ({}));
vi.mock("./i18n", () => ({ getLocale: () => "ar", useT: () => (key: string) => key }));
vi.mock("../components/Icon", () => ({ Icon: "Icon" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { warning: "mark", surfaceVariant: "field" } }) }));

const LRM = "‎";
interface Node { type: unknown; props: { children?: unknown; style?: unknown } }
/** The whole text of a drawn node, marks included. */
const drawn = (node: unknown): string => Array.isArray(node) ? node.map(drawn).join("")
  : node && typeof node === "object" ? drawn((node as Node).props.children) : node === null || node === undefined || typeof node === "boolean" ? "" : String(node);
const find = (node: unknown, type: string): Node[] => Array.isArray(node) ? node.flatMap(n => find(n, type))
  : node && typeof node === "object" ? [...((node as Node).type === type ? [node as Node] : []), ...find((node as Node).props.children, type)] : [];
/** What Android does: the first strong sign of a line, else the layout. */
const side = (line: string) => /[‎A-Za-z]/.exec(line)?.index === undefined ? "layout"
  : (/[֐-ࣿ]/.exec(line)?.index ?? Infinity) < /[‎A-Za-z]/.exec(line)!.index ? "right" : "left";
const JSON_WORK = JSON.stringify({ checks: ["npm test", "npm run lint"], note: "مرحبا (1)", n: [[1], { a: {} }] }, null, 2);

describe.each(["android", "ios"])("a text to be approved, in an Arabic app on %s", system => {
  beforeEach(() => { os.now = system; os.rtl = true; });

  it("draws every line of JSON left to right and changes no other character", () => {
    const [main, , order] = find(ExactText({ text: JSON_WORK, dir: "ltr" }), "Text");
    const text = drawn(main);
    // The one line with Arabic letters beside digits stands below once more, in its own order.
    expect(drawn(order)).toBe(`${LRM}‭  "note": "مرحبا (1)",‬`);
    expect(text.split("\n").map(side)).toEqual(JSON_WORK.split("\n").map(() => "left"));
    expect(text.split(LRM).join("")).toBe(JSON_WORK);
    expect(text.split("\n").every(line => line.startsWith(LRM) && line.lastIndexOf(LRM) === 0)).toBe(true);
  });

  it("keeps a direction sign that came from outside visible, and never draws it", () => {
    const text = drawn(ExactText({ text: "{\n  ‮rm‬ ‎⁦x⁩\n}", dir: "ltr" }));
    for (const code of ["202E", "202C", "200E", "2066", "2069"]) expect(text).toContain(`[U+${code}]`);
    expect(text).not.toMatch(/[‪-‮]/);
    expect(text.split(LRM)).toHaveLength(4); // ours only: one for each of the three lines
  });

  it("leaves an Arabic sentence its own direction, but not the bracket line beside it", () => {
    const text = drawn(ExactText({ text: "مرحبا\n{\n(1)" }));
    expect(text.split("\n").map(line => line.startsWith(LRM))).toEqual([false, true, true]);
  });

  it("draws the text a computer will type the same way", () => {
    const review = { op: "type", value: "{\n(1)\nمرحبا", x: null, y: null, app: "com.apple.Notes",
      target: { appName: "Notes", windowTitle: "(2)", field: null, background: false } } as unknown as Parameters<typeof ComputerReview>[0]["review"];
    const rows = find(ComputerReview({ review }), "Text").map(drawn);
    expect(rows).toContain(`${LRM}{⁦↵⁩\n${LRM}(1)⁦↵⁩\nمرحبا`);
    expect(rows).toContain(`${LRM}(2)`);
  });

  it("draws a plan and a short code to compare the same way", () => {
    expect(drawnLines("{\nplan\nخطة\n}", "auto")).toBe(`${LRM}{\n${LRM}plan\nخطة\n${LRM}}`);
    const card = SealedCompanionCard({ view: { step: "ask", computer: "12 34 56", phone: "78 90 12" }, companion: {} } as never);
    expect(find(card, "Text").map(drawn)).toEqual(expect.arrayContaining([`${LRM}12 34 56`, `${LRM}78 90 12`]));
    expect(find(card, "Text").some(n => (n.props as { selectable?: boolean }).selectable)).toBe(false);
  });
});

describe("a text that is read in another order than it is written", () => {
  const rows = (node: unknown) => find(node, "Text").filter(n => drawn(n).includes("‭")).map(drawn);
  it("draws only such lines a second time, left to right as written", () => {
    const text = "Pay 5 to me\nادفع 100 إلى bob\nمرحبا بك";
    const node = ExactText({ text });
    expect(drawn(find(node, "Text")[0])).toBe(`${LRM}Pay 5 to me\nادفع 100 إلى bob\nمرحبا بك`);
    expect(rows(node)).toEqual([`${LRM}‭ادفع 100 إلى bob‬`]);
  });
  it("does so in a command whose Arabic words change places around a sign, and not for one Arabic word", () => {
    expect(rows(ExactText({ text: "مرحبا, خطة", dir: "ltr" }))).toHaveLength(1);
    expect(rows(ExactText({ text: "مرحبا, خطة" }))).toHaveLength(0);
    expect(rows(ExactText({ text: "\"خطة\"", dir: "ltr" }))).toHaveLength(0);
  });
  it("does not take Arabic digits, commas or vowel signs for letters", () => {
    for (const weak of ["٣٤ (1)", "،", "ً(1)", "٪"]) expect(drawnLines(weak, "auto")).toBe(LRM + weak);
    for (const strong of ["ا (1)", "ש (1)", "پ"]) expect(drawnLines(strong, "auto")).toBe(strong);
  });
});

describe("a sign that is drawn for a character nobody could see", () => {
  const styled = (node: unknown) => find(node, "Text").filter(n => (n.props.style as { backgroundColor?: string } | undefined)?.backgroundColor === "field").map(drawn);
  it("does not look or sound like the same letters in the text, and is explained", () => {
    const node = ExactText({ text: "a​b [U+200B]" });
    expect(styled(node)).toEqual(["⁦[U+200B]⁩"]);
    expect((find(node, "Text")[0]!.props as { accessibilityLabel?: string }).accessibilityLabel).toBe("a exact.sign b [U+200B]");
    expect(find(node, "Text").length).toBe(3); // the text, the sign in it and the explanation
  });
  it("needs neither label nor explanation when there is none", () => {
    const node = ExactText({ text: "a [U+200B]\nb" });
    expect(find(node, "Text")).toHaveLength(1);
    expect((find(node, "Text")[0]!.props as { accessibilityLabel?: string }).accessibilityLabel).toBeUndefined();
  });
  it("shows a line break in a value of one line, which then has no second row", () => {
    const node = ExactText({ text: "Read\n2. Approve", line: true });
    expect(styled(node)).toEqual(["⁦↵⁩"]);
    expect(drawn(find(node, "Text")[0])).not.toContain("\n");
  });
  it("shows doubled, edge and tab spaces of a command only", () => {
    expect(styled(ExactText({ text: "rm  -r\tx ", strict: true, dir: "ltr" }))).toEqual(["␣", "␣", "⇥", "␣"].map(s => `⁦${s}⁩`));
    expect(styled(ExactText({ text: "rm  -r\tx " }))).toEqual([]);
    expect(drawn(ExactText({ text: "a \n b\t", dir: "ltr" }))).toBe(`${LRM}a \n${LRM} b\t`);
  });
  it.each(["❤️", "1️⃣", "\u{1f469}‍\u{1f4bb}", "\u{1f469}\u{1f3fd}‍\u{1f4bb}", "\u{1f3f3}️‍\u{1f308}", "10 EUR", "می‌خواهم"])(
    "leaves %j in a message as it is, and marks it in a signed text", text => {
      expect(styled(ExactText({ text, prose: true }))).toEqual([]);
      expect(drawn(find(ExactText({ text, prose: true }), "Text")[0]).split(LRM).join("")).toBe(text);
      expect(styled(ExactText({ text })).length).toBeGreaterThan(0);
    });
  it.each(["a️", "a‍b", "\u{1f469}‍x", "\u{1f4bb}‍\u{1f697}", "a‌b", "م‌", "  x", "x ", "a  b", "a​b"])(
    "still marks %j in a message", text => {
      expect(styled(ExactText({ text, prose: true })).length).toBeGreaterThan(0);
    });
});

describe("numbers in Arabic digits", () => {
  const second = (node: unknown) => find(node, "Text").filter(n => drawn(n).includes("‭")).length;
  it.each(["Raise limit ١٠٠ → ٥٠٠", "۱۰ - ۵", "١٠٠ ٥٠٠",
    "٢٠٢٦-١٢", "a ١ x ٢ = ٣", "\u{1e951} → \u{1e955}"])(
    "change places without a letter, so %j is shown in its own order too", text => {
      for (const dir of ["ltr", "auto"] as const) {
        expect(reordersLine(text, dir)).toBe(true);
        expect(second(ExactText({ text: `Hello\n${text}`, dir }))).toBe(1);
      }
      expect(reordered(`Hello\n${text}`)).toBe(true);
    });
  it.each(["Raise limit to ٥٠٠", "١٠٠ to ٥٠٠", "١٬٠٠٠٫٥",
    "١٢:٣٠", "١\n٢", "100 → 500", "١ と ٢"])("keep their places in %j", text => {
    for (const line of text.split("\n")) expect(reordersLine(line, "ltr")).toBe(false);
    expect(reordered(text)).toBe(false);
  });
  it("are shown a second time in what the computer will type", () => {
    const review = { op: "type", value: "١٠٠ → ٥٠٠", x: null, y: null, app: "com.apple.Notes",
      target: { appName: "Notes", windowTitle: "Bank", field: null, background: false } } as unknown as Parameters<typeof ComputerReview>[0]["review"];
    expect(find(ComputerReview({ review }), "Text").map(drawn).filter(row => row.includes("١٠٠"))).toHaveLength(2);
  });
});

describe("unseen characters of ordinary writing in a message", () => {
  const marks = (text: string, options: object = { prose: true }) => exactPieces(text, options).filter(piece => piece.mark).map(piece => piece.text);
  const tags = (text: string) => Array.from(text, c => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
  it.each([
    ["Persian, also with a vowel sign", "می‌خواهم میَ‌رود"],
    ["French", "Prêt ! Vraiment ?! « Oui » : 12 500 €, 5 kg, (quoi ?)"],
    ["a sign before the number", "€ 5 und § 12"],
    ["Japanese", "　日本語です。　次の文\n　　次の段落"],
    ["Hindi", "क्‍ष र्‍य"],
    ["the flags of England, Scotland and Wales", ["gbeng", "gbsct", "gbwls"].map(name => `\u{1f3f4}${tags(name)}\u{e007f}`).join(" ")],
  ])("leaves %s as it is", (_, text) => {
    expect(marks(text)).toEqual([]);
    expect(exactPieces(text, { prose: true }).map(piece => piece.text).join("")).toBe(text);
    expect(marks(text, {}).length).toBeGreaterThan(0);
  });
  it.each([
    ["after a letter that joins nothing", "د‌ب ا‌ب ر‌ب و‌ب", 4],
    ["before a letter that joins nothing", "ب‌ء", 1],
    ["in an address", "می‌خ@example.invalid https://example.invalid/می‌خ می‌خ.example", 3],
    ["between words", "pay now to bob", 2],
    ["between a number and a word", "5 apples 5 USDT", 2],
    ["before punctuation that goes on, or after an address", "a ?b=1 example.invalid/a ?", 2],
    ["as a wide space in other text", "a　b 　c", 2],
    ["as three wide spaces at a start", "　　　日本", 3],
    ["as a joiner elsewhere in Hindi", "क‍ष क्‍a", 2],
    ["in another flag", `\u{1f3f4}${tags("usca")}\u{e007f}`, 5],
    ["in a flag that says more", `\u{1f3f4}${tags("gbengx")}\u{e007f}`, 7],
    ["in a flag without its end", `\u{1f3f4}${tags("gbeng")}`, 5],
    ["in tags after a letter", `a${tags("gbeng")}\u{e007f}`, 6],
  ])("marks what nobody could see %s", (_, text, count) => { expect(marks(text)).toHaveLength(count); });

  it("leaves only the picture form of an emoji in the description of an approval", () => {
    const options = { emoji: true };
    for (const text of ["I ❤️ it", "1️⃣", "⚠️ ✔️"]) expect(marks(text, options)).toEqual([]);
    for (const text of ["a️", "1️", "\u{1f4bb}️", "❤︎", "5 kg", "می‌خ"]) expect(marks(text, options)).toHaveLength(1);
    expect(marks("❤️️", options)).toHaveLength(2);
  });

  it("reads a value that is no text without breaking, and names it", () => {
    for (const [value, text] of [[{ a: 1 }, "{\"a\":1}"], [7, "7"], [["x"], "[\"x\"]"], [false, "false"], [null, ""], [undefined, ""]] as const) {
      expect(brief(value)).toEqual({ text, whole: true });
      expect(named(value)).toBe(text);
    }
  });

  it("names an approval on one short line, with its unseen characters", () => {
    expect(named(" Pay​ 5\nto bob ")).toBe("Pay[U+200B] 5 ↵ to bob");
    expect(named("x".repeat(120))).toBe("x".repeat(120));
    expect(named("x".repeat(5000))).toBe(`${"x".repeat(120)}…`);
  });
});

describe("a long text without spaces", () => {
  // Read again around each of its signs it took seconds and stopped the screen.
  it.each([["letters", "ب\u200c"], ["tags", "\u{e0061}"], ["no-break spaces", "a\u00a0!"]])("of %s is drawn at once", (_name, part) => {
    const from = performance.now();
    exactPieces(part.repeat(Math.ceil(20_000 / part.length)), { prose: true });
    expect(performance.now() - from).toBeLessThan(1_500);
  });
  it("with thousands of unseen characters is one marked run", () => {
    const text = "a\u200b".repeat(5_000) + "\nend";
    const drawn = find(ExactText({ text, prose: true }), "Text");
    expect(drawn.length).toBeLessThan(10);
    expect(JSON.stringify(drawn[0])).toContain("U+200B");
    expect(JSON.stringify(drawn[0])).toContain("end");
  });
  it("with many lines and nothing unseen is drawn as it is", () => {
    const text = "line\n".repeat(1_000);
    const drawn = find(ExactText({ text, prose: true }), "Text");
    expect(drawn).toHaveLength(1);
  });
  it("counts as an address, so its unseen characters are marked", () => {
    const signs = (text: string) => exactPieces(text, { prose: true }).filter(piece => piece.mark).length;
    expect(signs("می\u200cشود")).toBe(0);
    expect(signs("ب".repeat(150) + "\u200cب")).toBe(1);
  });
});

describe("a button label", () => {
  const label = () => find(Button({ children: "إعادة المحاولة" }), "Text")[0]!;
  it("has room to stay on one line in Arabic on Android", () => {
    os.now = "android"; os.rtl = true;
    expect(drawn(label())).toBe("إعادة المحاولة ");
    expect(label().props.style).toMatchObject({ letterSpacing: 0 });
  });
  it.each([["ios", true], ["android", false]])("is as before on %s, right to left: %s", (system, rtl) => {
    os.now = system; os.rtl = rtl;
    expect(drawn(label())).toBe("إعادة المحاولة");
    expect(label().props.style).toMatchObject({ letterSpacing: -0.1 });
  });
  it("stays beside its icon: a row that wraps draws it under the icon, outside the button", () => {
    const row = find(Button({ children: "إيقاف التشغيل", icon: "stop" }), "View")[0]!;
    expect(row.props.style).toMatchObject({ flexDirection: "row" });
    expect(row.props.style).not.toHaveProperty("flexWrap");
  });
  it("has the whole width under its icon at large text", () => {
    os.scale = 1.5;
    try {
      expect(find(Button({ children: "Genehmigen", icon: "check" }), "View")[0]!.props.style).toMatchObject({ flexDirection: "column", alignItems: "center" });
      expect(find(Button({ children: "Genehmigen" }), "View")[0]!.props.style).toMatchObject({ flexDirection: "row" });
    } finally { os.scale = 1; }
  });
});

describe("a button with a row of its own", () => {
  const row = (children: string, scale: number, width = 390) => {
    os.scale = scale; os.width = width;
    try { return find(Button({ children, icon: "stop", ownRow: true }), "View")[0]!.props.style; } finally { os.scale = 1; os.width = 390; }
  };
  it.each([["Stop run", 3.1], ["إيقاف التشغيل", 2], ["停止运行", 3.1], ["Stop run", 1]])("%s at %s: the icon stands beside a label that fits", (label, scale) => {
    expect(row(label, scale)).toMatchObject({ flexDirection: "row" });
    expect(row(label, scale)).not.toHaveProperty("flexWrap");
  });
  it.each([["Ausführung stoppen", 3.1, 390], ["Stop run", 3.1, 320]])("%s at %s on %s points: a label that may not fit keeps the whole width under it", (label, scale, width) => {
    expect(row(label, scale, width)).toMatchObject({ flexDirection: "column" });
  });
});

describe("a line of the app's own words and a name", () => {
  const order = computerReviewCopy("order"), marks = computerReviewCopy("marks");
  const line = (parts: Parameters<typeof ExactLine>[0]["parts"]) => drawn(ExactLine({ parts }));
  beforeEach(() => { os.now = "android"; os.rtl = true; });

  it("has no note and no second copy for the app's own Arabic words", () => {
    expect(drawn(ExactText({ line: true, text: "1. Ada · لم يوقّع بعد" }))).toContain(order);
    expect(line([own("1. "), "Ada", own(" · لم يوقّع بعد")])).toBe("\u200f1. \u2068Ada\u2069 · لم يوقّع بعد");
  });
  it("shows a name that is read in another order a second time, the name alone", () => {
    const name = "سارة 12 Ltd";
    const text = line([own("المراجع: "), name]);
    expect(text).toContain(order);
    expect(text.split(order)[1]).toBe(`${LRM}\u202d${name}\u202c`);
  });
  it.each([true, false])("marks a turning sign in a name and lets it turn nothing outside, right to left: %s", rtl => {
    os.rtl = rtl;
    const text = line([own("Owner: "), "a\u202eb\u2069c", own(" · not signed")]);
    expect(text).toContain("[U+202E]");
    expect(text).toContain("[U+2069]");
    expect(text).not.toContain("\u202e");
    expect(text).toContain(marks);
  });
  it("names the sign for the screen reader, the app's words as they are", () => {
    const main = find(ExactLine({ parts: [own("Owner: "), "a\u200bb"] }), "Text")[0]!;
    expect(main.props).toMatchObject({ accessibilityLabel: "Owner: a exact.sign b" });
  });
  it("keeps an Arabic name apart in a line from left to right, and leaves a Latin one as it is", () => {
    os.rtl = false;
    expect(line([own("1. "), "سارة", own(" · not signed")])).toContain("1. \u2068سارة\u2069 · not signed");
    expect(line([own("1. "), "Ada", own(" · not signed")])).toBe(`${LRM}1. Ada · not signed`);
  });
  it("two names cannot trade their Arabic numbers", () => {
    os.rtl = false;
    expect(line(between(["Plan ٣", "٤ Ltd"], " · "))).toContain("⁨Plan ٣⁩ · ⁨٤ Ltd⁩");
  });
  it("a line break in a name is a sign and makes no line of its own", () => {
    const text = line([own("1. "), "Ada\n2. Cy"]);
    expect(text).toContain("↵");
    expect(text.split(marks)[0]).not.toContain("\n");
  });
  it("the title of an outside control is said once; a target that turns is still said twice, itself alone", () => {
    const title = "إيقاف مؤقت · n8n";
    expect(drawn(ExactText({ text: title }))).toContain(order); // as a foreign text it would be
    expect(line([own(title)])).toBe(`‏${title}`);
    expect(line([own(`${title} · `), "Shop · Weekly export"])).not.toContain(order);
    const target = "متجر · Weekly 7";
    expect(line([own(`${title} · `), target]).split(order)[1]).toBe(`${LRM}‭${target}‬`);
  });
  it("an emoji in a target gets no mark where the text of an approval gets none", () => {
    const parts = [own("Pause · "), "❤️ Shop"];
    expect(line(parts)).toContain(marks);
    expect(drawn(ExactLine({ parts, emoji: true }))).not.toContain(marks);
  });
  it("one foreign value alone is drawn as ever", () => {
    expect(ExactLine({ parts: ["سارة 12"] })).toMatchObject({ type: ExactText, props: { line: true, text: "سارة 12" } });
  });
  it("puts a foreign value where the sentence of the app wants it", () => {
    expect(around(slot => `Memory ${slot} of the run`, between(["a", "b"], ", "))).toEqual([own("Memory "), "a", own(", "), "b", own(" of the run")]);
    expect(around(slot => `Memory ${slot}`, ["a"])).toEqual([own("Memory "), "a"]);
  });
});

describe("JSON and code of several lines", () => {
  // React Native swaps left and right in a layout from right to left: there "right" is the left edge.
  it.each([[true, "right"], [false, "left"]])("stand at the left edge, right to left: %s", (rtl, side) => {
    os.rtl = rtl;
    const style = (node: unknown) => Object.assign({}, ...[find(node, "Text")[0]!.props.style].flat().filter(Boolean) as object[]);
    expect(style(ExactText({ dir: "ltr", text: '{\n  "a": 1\n}' }))).toMatchObject({ textAlign: side });
    expect(style(ExactText({ dir: "ltr", line: true, text: "ex-102" }))).not.toHaveProperty("textAlign");
    expect(style(ExactText({ text: "مرحبا" }))).not.toHaveProperty("textAlign");
  });
});
