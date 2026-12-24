import { beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "../components/Button";
import { ComputerReview } from "../components/ComputerReview";
import { ExactText } from "../components/ExactText";
import { SealedCompanionCard } from "../components/SealedCompanionCard";
import { drawnLines } from "./bidi";

// KOD-02, look of 2026-12-24: Android in Arabic drew "}" for a line that is only "{". Android ignores writingDirection and
// takes a line's direction from its first strong sign; a line without one follows the layout and its brackets are mirrored.

const os = vi.hoisted(() => ({ now: "android", rtl: true }));
vi.mock("react-native", () => ({
  Text: "Text", View: "View", Pressable: "Pressable", ActivityIndicator: "ActivityIndicator",
  Platform: { get OS() { return os.now; } }, I18nManager: { get isRTL() { return os.rtl; } },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("expo-haptics", () => ({}));
vi.mock("./i18n", () => ({ getLocale: () => "ar", useT: () => (key: string) => key }));
vi.mock("../components/Icon", () => ({ Icon: "Icon" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { warning: "mark" } }) }));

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
    const text = drawn(ExactText({ text: JSON_WORK, dir: "ltr" }));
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
});
