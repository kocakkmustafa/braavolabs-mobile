import { readFileSync, readdirSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import type { Pipeline, RunDetail } from "./api";
import { LTR_TEXT } from "./bidi";
import * as choiceLib from "./codeTaskChoice";
import { NO_CHOICE, computerRows, confirmComputer, machineNotice, pickComputer, readChoice, settleChoice, type ComputerChoice } from "./codeTaskChoice";
import { codeTaskShown, codeTaskSpoken, type CodeTaskKey, type CodeTaskValues } from "./codeTaskSpoken";
import { planCodeTask, type EnrolledComputer } from "./codeTaskDispatch";
import { SUPPORTED_LOCALES, getLocale, setLocale, t, type Locale } from "./i18n";
import { getPalette } from "./palette";

const A = "11111111-2222-4333-8444-aaaaaaaaaaaa";
const B = "11111111-2222-4333-8444-bbbbbbbbbbbb";
const mac: EnrolledComputer = { computerId: A, label: "Studio Mac", revoked: false };
const laptop: EnrolledComputer = { computerId: B, label: "Laptop", revoked: false };
const two = [mac, laptop];

afterEach(() => setLocale("en", { persist: false }));

// KOD-02 b2: the texts are `codeTask.*` in lib/i18n.ts and lib/locales/*, read through t().
const KEYS: CodeTaskKey[] = ["title", "listUnavailable", "listEmpty", "rowId", "rowRevoked", "rowUnsafe", "gone",
  "confirmPrompt", "confirmAction", "confirmed", "match", "waiting", "server", "other", "unconfirmed", "lastMatch", "lastOther",
  "rowUnnamed", "nameHelp", "nameLabel", "namePlaceholder", "nameSave", "nameRefused", "nameFailed", "approveLater", "chooseFirst", "changed", "ownerRequired", "startThere"];
function inLocale<R>(locale: Locale, read: () => R): R {
  const before = getLocale();
  setLocale(locale, { persist: false });
  try { return read(); } finally { setLocale(before, { persist: false }); }
}
/** What the screen shows for a key, as the components build it. */
const codeTaskCopy = (key: CodeTaskKey, values: CodeTaskValues = {}, locale: Locale = getLocale()) => inLocale(locale, () => t(`codeTask.${key}`, codeTaskShown(values)));
/** The raw template of every key in a locale. */
const copyOf = (locale: Locale) => inLocale(locale, () => Object.fromEntries(KEYS.map((k) => [k, t(`codeTask.${k}`)]))) as Record<CodeTaskKey, string>;

describe("choice", () => {
  it("starts with nothing chosen, also for a list of one", () => {
    expect(readChoice([mac], NO_CHOICE)).toEqual({ kind: "none" });
  });
  it("needs a pick and then the tap on that computer's own id", () => {
    const picked = pickComputer(NO_CHOICE, A);
    expect(readChoice(two, picked)).toMatchObject({ kind: "picked", shortId: "aaaaaaaaaaaa", confirmed: false });
    expect(confirmComputer(picked, "bbbbbbbbbbbb")).toBe(picked);
    expect(confirmComputer(NO_CHOICE, "aaaaaaaaaaaa")).toBe(NO_CHOICE);
    expect(readChoice(two, confirmComputer(picked, "aaaaaaaaaaaa"))).toMatchObject({ confirmed: true });
  });
  it("drops the confirmation when another computer is picked, and does not restore it", () => {
    const confirmed = confirmComputer(pickComputer(NO_CHOICE, A), "aaaaaaaaaaaa");
    expect(pickComputer(confirmed, A)).toBe(confirmed);
    const other = pickComputer(confirmed, B);
    expect(other.acknowledgedShortId).toBeNull();
    expect(pickComputer(other, A).acknowledgedShortId).toBeNull();
  });
  it("is gone when the computer leaves the list, is revoked or the list is not read", () => {
    const confirmed = confirmComputer(pickComputer(NO_CHOICE, A), "aaaaaaaaaaaa");
    for (const list of [[laptop], [{ ...mac, revoked: true }, laptop], [], null]) expect(readChoice(list, confirmed)).toEqual({ kind: "gone" });
  });
  it("must be confirmed again after the computer went missing and returned; an unread list changes nothing", () => {
    const confirmed = confirmComputer(pickComputer(NO_CHOICE, A), "aaaaaaaaaaaa");
    expect(settleChoice(two, confirmed)).toBe(confirmed);
    expect(settleChoice(null, confirmed)).toBe(confirmed);
    const settled = settleChoice([laptop], confirmed);
    expect(readChoice([laptop], settled)).toEqual({ kind: "gone" });
    expect(readChoice(two, settled)).toMatchObject({ kind: "picked", confirmed: false });
  });
  it("feeds the gate: only a confirmed choice passes", () => {
    const pipeline = { id: "p1", companyId: "c1", company: { status: "ACTIVE" }, name: "t", steps: [] } as unknown as Pipeline;
    const plan = (c: ComputerChoice) =>
      planCodeTask({ fresh: pipeline, scope: { pipelineId: "p1", companyId: "c1" }, computers: two, ...c });
    const picked = pickComputer(NO_CHOICE, A), confirmed = confirmComputer(picked, "aaaaaaaaaaaa");
    expect(plan(NO_CHOICE)).toEqual({ ok: false, block: "no_target" });
    expect(plan(picked)).toEqual({ ok: false, block: "not_acknowledged" });
    expect(plan(confirmed)).toMatchObject({ ok: true, computerId: A });
  });
});

describe("rows", () => {
  it("tells an unread list from an empty one", () => {
    expect(computerRows(null)).toBeNull();
    expect(computerRows(undefined)).toBeNull();
    expect(computerRows([])).toEqual([]);
  });
  it("shows unusable entries as unusable instead of hiding them", () => {
    const clash = { computerId: "99999999-2222-4333-8444-aaaaaaaaaaaa", label: "x", revoked: false };
    expect(computerRows([mac, clash])!.map((r) => r.usable)).toEqual([false, false]);
    expect(computerRows([{ ...mac, revoked: true }])).toEqual([{ usable: false, reason: "revoked", label: "Studio Mac", shortId: "aaaaaaaaaaaa" }]);
    expect(computerRows([{ computerId: A, label: "x" }])).toEqual([{ usable: false, reason: "unsafe", label: "x", shortId: "aaaaaaaaaaaa" }]);
    const nameless = { ...mac, label: "" };
    expect(computerRows([nameless, laptop])).toMatchObject([{ usable: false, reason: "unnamed", label: "", shortId: "aaaaaaaaaaaa" }, { usable: true }]);
    // A name would not make these usable.
    expect(computerRows([nameless, { ...clash, label: "" }])).toMatchObject([{ reason: "unsafe" }, { reason: "unsafe" }]);
    expect(computerRows([{ ...nameless, revoked: true }])).toMatchObject([{ reason: "revoked" }]);
    expect(computerRows([null, { computerId: 5 }, { computerId: "x", revoked: false }] as unknown as EnrolledComputer[]))
      .toEqual(Array(3).fill({ usable: false, reason: "unsafe", label: "", shortId: null }));
  });
});

const SESSION = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const started = "2026-12-20T15:00:00.000Z";
const run = (o: Record<string, unknown> = {}) => ({
  id: "r1", status: "RUNNING", executionHost: "computer",
  executionAssignment: { runId: "r1", stepId: "s1", startedAt: started, sessionId: SESSION, revision: 1, computer: "aaaaaaaaaaaa", ttlMs: 9000 },
  workSessionUsage: { version: "work-session-usage.v1", operation: "replace", closed: false, sessionId: SESSION, revision: 1, jobs: [{ runId: "r1" }] },
  steps: [{ id: "s1", status: "RUNNING", startedAt: started }], ...o,
}) as unknown as RunDetail;

describe("observed machine", () => {
  it.each([
    ["the chosen computer", run(), A, "r1", { kind: "match", shortId: "aaaaaaaaaaaa" }],
    ["another computer, named by its own id", run(), B, "r1", { kind: "other", seenShortId: "aaaaaaaaaaaa" }],
    ["the server", run({ executionHost: "server" }), A, "r1", { kind: "server" }],
    ["an unproven computer", run({ workSessionUsage: undefined }), A, "r1", { kind: "unconfirmed" }],
    ["not reported yet", run({ status: "PENDING", executionHost: "unknown" }), A, "r1", { kind: "waiting" }],
    ["finished without proof", run({ status: "COMPLETED" }), A, "r1", { kind: "unconfirmed" }],
    ["finished, never reported", run({ status: "COMPLETED", executionHost: undefined }), A, "r1", { kind: "unconfirmed" }],
    ["an unknown status", run({ status: "NEW_STATE", executionHost: undefined }), A, "r1", { kind: "unconfirmed" }],
    ["a different run", run(), A, "r2", { kind: "unconfirmed" }],
    ["a malformed target", run(), "x", "r1", { kind: "unconfirmed" }],
    ["no run", null, A, "r1", { kind: "unconfirmed" }],
  ] as const)("%s", (_name, detail, target, id, expected) => {
    expect(machineNotice(detail, target, id, true)).toEqual(expected);
  });

  const used = (computer: unknown, o: Record<string, unknown> = {}) => run({
    status: "COMPLETED", executionHost: "unknown", executionAssignment: undefined,
    steps: [{ id: "s0", status: "COMPLETED", startedAt: started, output: { executor: { computer } } }],
    executorSettlement: { steps: [{ stepId: "s0", attempt: started, status: "succeeded" }], successVerified: true }, ...o,
  });
  const chosen = { kind: "lastMatch", shortId: "aaaaaaaaaaaa" }, unconfirmed = { kind: "unconfirmed" };
  it.each([
    ["finished on the chosen computer", used("aaaaaaaaaaaa"), chosen],
    ["waiting for approval after a step on the chosen computer", used("aaaaaaaaaaaa", { status: "WAITING_APPROVAL" }), chosen],
    ["finished on another computer", used("bbbbbbbbbbbb"), { kind: "lastOther", seenShortId: "bbbbbbbbbbbb" }],
    ["an output without the server's settlement", used("aaaaaaaaaaaa", { executorSettlement: undefined }), unconfirmed],
    ["a settlement of another step", used("aaaaaaaaaaaa", { executorSettlement: { steps: [{ stepId: "zz", status: "succeeded" }] } }), unconfirmed],
    ["an unreadable settlement", used("aaaaaaaaaaaa", { executorSettlement: { steps: [], successVerified: false } }), unconfirmed],
    ["an unknown effect", used("aaaaaaaaaaaa", { executorSettlement: { steps: [{ stepId: "s0", status: "unknown" }] } }), unconfirmed],
    ["a second effect of the same step", used("aaaaaaaaaaaa", { executorSettlement: { steps: [{ stepId: "s0", status: "succeeded" }, { stepId: "s0", status: "failed" }] } }), unconfirmed],
    ["an unreadable computer", used({ x: 1 }), unconfirmed],
    ["a revoked computer while running", used("aaaaaaaaaaaa", { status: "RUNNING", executorState: "revoked" }), unconfirmed],
  ] as const)("settled steps: %s", (_name, detail, expected) => {
    expect(machineNotice(detail as RunDetail, A, "r1", false)).toEqual(expected);
  });
  it("a computer that is briefly offline does not raise a warning, and does not hide an earlier proven step", () => {
    const offline = { status: "RUNNING", executorState: "offline" };
    expect(machineNotice(used("aaaaaaaaaaaa", offline), A, "r1", false)).toEqual(chosen);
    expect(machineNotice(used("aaaaaaaaaaaa", { ...offline, executorSettlement: { steps: [{ stepId: "s0", status: "unknown" }] } }), A, "r1", false)).toEqual({ kind: "waiting" });
    expect(machineNotice(used("bbbbbbbbbbbb", offline), A, "r1", false)).toMatchObject({ kind: "lastOther" });
  });
  it("a retry adopted by a new step row stays not confirmed (known limit)", () => {
    const steps = [{ id: "s0", status: "FAILED" }, { id: "s1", status: "COMPLETED", output: { executor: { computer: "aaaaaaaaaaaa" } } }];
    expect(machineNotice(used("aaaaaaaaaaaa", { steps }), A, "r1", false)).toEqual(unconfirmed);
  });
  it.each(["revoked", "unverified"])("a live run whose computer is %s is a warning, not waiting", (executorState) => {
    expect(machineNotice(run({ executionHost: "unknown", executionAssignment: undefined, executorState }), A, "r1", true)).toEqual(unconfirmed);
  });
  it.each(["revoked", "unverified"])("a current match on a computer the server calls %s is no good news", (executorState) => {
    expect(machineNotice(run({ executorState }), A, "r1", true)).toEqual(unconfirmed);
    expect(machineNotice(run({ executorState }), B, "r1", true)).toEqual({ kind: "other", seenShortId: "aaaaaaaaaaaa" });
  });
  it("a step that ran elsewhere outranks a current match", () => {
    const mixed = run({
      steps: [{ id: "s0", status: "COMPLETED", output: { executor: { computer: "bbbbbbbbbbbb" } } }, { id: "s1", status: "RUNNING", startedAt: started }],
      executorSettlement: { steps: [{ stepId: "s0", status: "succeeded" }] },
    });
    expect(machineNotice(mixed, A, "r1", true)).toEqual({ kind: "lastOther", seenShortId: "bbbbbbbbbbbb" });
  });
  it("claims nothing about now once the observation's lease ran out", () => {
    expect(machineNotice(run(), A, "r1", false)).toEqual(unconfirmed);
    expect(machineNotice(run(), B, "r1", false)).toEqual(unconfirmed);
  });
});

describe("copy, all shipped locales", () => {
  const en = copyOf("en");
  const keys = KEYS;
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  it("covers exactly the supported locales", () => {
    expect(SUPPORTED_LOCALES).toHaveLength(14);
  });
  it.each(SUPPORTED_LOCALES)("%s has every key, translated, with the same values", (loc) => {
    const c = copyOf(loc);
    expect(Object.keys(c).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      expect(c[k], `${loc}.${k}`).not.toBe(`codeTask.${k}`);
      expect(c[k].trim()).not.toBe("");
      expect(slots(c[k]), `${loc}.${k}`).toEqual(slots(en[k]));
      if (loc !== "en") expect(c[k], `${loc}.${k}`).not.toBe(en[k]);
    }
  });
  it("keeps the catalog out of a file of its own", () => {
    expect(() => readFileSync(new URL("./codeTaskCopy.ts", import.meta.url))).toThrow();
    for (const f of ["../components/CodeTaskPicker.tsx", "../components/CodeTaskMachineLine.tsx"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(src).toMatch(/\bt\(["`]codeTask\./);
      expect(src).not.toContain("codeTaskCopy");
    }
  });
  it("isolates the id and the name on screen, spells the id for a screen reader, and fills in one pass", () => {
    expect(codeTaskCopy("confirmed", { label: "{id}", id: "ab12" }, "ar")).toContain("⁨{id}⁩");
    expect(codeTaskCopy("confirmed", { label: "Mac", id: "ab12" }, "ar")).toContain("⁦ab12⁩");
    expect(inLocale("en", () => codeTaskSpoken("rowId", { id: "ab12" }))).toBe("ID a b 1 2");
  });
});

const announce = vi.fn();
// Actual component JSX with inert native nodes, not a native layout or assistive technology test.
type Node = { type: string; props: any; children: unknown[] };
const nodes = (n: unknown): Node[] => Array.isArray(n) ? n.flatMap(nodes) : n && typeof n === "object" && "type" in n ? [n as Node, ...nodes((n as Node).children)] : [];
const text = (n: unknown): string => Array.isArray(n) ? n.map(text).join("") : typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? text((n as Node).children) : "";
function component(name: "CodeTaskPicker" | "CodeTaskMachineLine") {
  const source = ts.createSourceFile(name, readFileSync(new URL(`../components/${name}.tsx`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
  const code = ts.transpileModule(fn.getText(source), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
  return runInNewContext(`${code}\n${name};`, {
    exports: {}, ...choiceLib, Platform: { OS: "ios" }, announceCommand: announce, t, codeTaskShown, codeTaskSpoken, LTR_TEXT, View: "View", Text: "Text", Pressable: "Pressable",
    useTheme: () => ({ colors: getPalette("light") }),
    element: (type: string, props: any, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
  }) as (props: any) => Node;
}

describe("CodeTaskPicker", () => {
  const Picker = component("CodeTaskPicker");
  const draw = (computers: readonly EnrolledComputer[] | null, choice: ComputerChoice = NO_CHOICE, disabled = false) => {
    const onChange = vi.fn();
    const all = nodes(Picker({ computers, choice, onChange, disabled }));
    return { onChange, all, radios: all.filter((n) => n.props.accessibilityRole === "radio"), button: all.find((n) => n.props.accessibilityRole === "button"), shown: text(all[0]) };
  };
  it("preselects nothing and offers no confirmation before a pick", () => {
    for (const list of [[mac], two]) {
      const p = draw(list);
      expect(p.radios.every((r) => r.props.accessibilityState.checked === false)).toBe(true);
      expect(p.button).toBeUndefined();
    }
  });
  it("walks pick, confirm, confirmed; each tap reports only its own step", () => {
    const first = draw(two);
    first.radios[0].props.onPress();
    const picked = first.onChange.mock.calls[0][0];
    expect(picked).toEqual({ targetId: A, acknowledgedShortId: null });
    const second = draw(two, picked);
    expect(second.radios.map((r) => r.props.accessibilityState.checked)).toEqual([true, false]);
    expect(text(second.button)).toBe("aaaaaaaaaaaa");
    expect(second.button!.props.accessibilityLabel).toBe("Confirm Studio Mac, ID a a a a a a a a a a a a");
    announce.mockClear();
    second.button!.props.onPress();
    expect(announce).toHaveBeenCalledExactlyOnceWith("Confirmed: Studio Mac, ID a a a a a a a a a a a a");
    const confirmed = second.onChange.mock.calls[0][0];
    expect(confirmed).toEqual({ targetId: A, acknowledgedShortId: "aaaaaaaaaaaa" });
    const third = draw(two, confirmed);
    expect(third.button).toBeUndefined();
    expect(third.shown).toContain("Confirmed:");
  });
  it("cannot pick a revoked computer and says so", () => {
    const p = draw([{ ...mac, revoked: true }, laptop]);
    expect(p.radios[0].props).toMatchObject({ disabled: true, accessibilityState: { checked: false, disabled: true } });
    p.radios[0].props.onPress();
    expect(p.onChange).not.toHaveBeenCalled();
    expect(p.shown).toContain("Access removed");
    expect(p.radios[0].props.accessibilityLabel).toMatch(/^Studio Mac, Access removed, ID a a/);
  });
  it("shows a vanished choice as gone, never as confirmed", () => {
    const p = draw([laptop], { targetId: A, acknowledgedShortId: "aaaaaaaaaaaa" });
    expect(p.shown).toContain("no longer available");
    expect(p.shown).not.toContain("Confirmed");
    expect(p.button).toBeUndefined();
  });
  it("does nothing while disabled", () => {
    const p = draw(two, { targetId: A, acknowledgedShortId: null }, true);
    p.radios[1].props.onPress();
    p.button!.props.onPress();
    expect(p.onChange).not.toHaveBeenCalled();
  });
  it("says the list was not read, which differs from an empty list", () => {
    expect(draw(null).shown).toContain("could not be read");
    expect(draw([]).shown).toContain("No computer is linked");
  });
  it("keeps 48-point targets and a left-to-right id in Arabic", () => {
    setLocale("ar", { persist: false });
    const p = draw(two, pickComputer(NO_CHOICE, A));
    for (const n of [...p.radios, p.button!]) expect(n.props.style.minHeight).toBe(48);
    expect(nodes(p.button!.children)[0].props.style.writingDirection).toBe("ltr");
    expect(p.shown).toContain(copyOf("ar").title);
  });
});

describe("CodeTaskMachineLine", () => {
  const Line = component("CodeTaskMachineLine");
  const c = getPalette("light");
  it.each([
    [A, run(), undefined, c.textPrimary, "Running on the computer you chose"],
    [A, run({ status: "PENDING", executionHost: "unknown" }), undefined, c.textMuted, "has not reported yet"],
    [B, run(), "alert", c.warning, "different computer"],
    [A, run({ executionHost: "server" }), "alert", c.warning, "cloud server"],
    [A, run({ status: "COMPLETED" }), "alert", c.warning, "not confirmed"],
  ] as const)("%#: only a match reads as good", (targetId, detail, role, color, words) => {
    const n = Line({ run: detail, targetId, runId: "r1", live: true });
    expect(n.props.accessibilityRole).toBe(role);
    expect(n.props.style.color).toBe(color);
    expect(text(n)).toContain(words);
  });
});

it("CodeTaskMachineLine shows the settled places and respects the lease", () => {
  const Line = component("CodeTaskMachineLine");
  const c = getPalette("light");
  const done = (computer: string) => run({
    status: "COMPLETED", executionHost: "unknown", steps: [{ id: "s0", status: "COMPLETED", output: { executor: { computer } } }],
    executorSettlement: { steps: [{ stepId: "s0", status: "succeeded" }] },
  });
  const good = Line({ run: done("aaaaaaaaaaaa"), targetId: A, runId: "r1", live: false });
  expect([good.props.accessibilityRole, good.props.style.color, text(good)]).toEqual([undefined, c.textPrimary, codeTaskCopy("lastMatch", { id: "aaaaaaaaaaaa" })]);
  const bad = Line({ run: done("bbbbbbbbbbbb"), targetId: A, runId: "r1", live: false });
  expect([bad.props.accessibilityRole, bad.props.style.color, text(bad)]).toEqual(["alert", c.warning, codeTaskCopy("lastOther", { id: "bbbbbbbbbbbb" })]);
  expect(text(Line({ run: run(), targetId: A, runId: "r1", live: false }))).toBe(codeTaskCopy("unconfirmed"));
});

it("is mounted only behind the switch, and makes no request of its own", () => {
  const users: Record<string, string[]> = { CodeTaskPicker: ["ComputerTargetSection.tsx"], CodeTaskMachineLine: ["runs/[id].tsx"], ComputerTargetSection: ["workflows/[id].tsx"] };
  const found: Record<string, string[]> = { CodeTaskPicker: [], CodeTaskMachineLine: [], ComputerTargetSection: [] };
  for (const dir of ["../app/", "../components/"]) {
    const files = readdirSync(new URL(dir, import.meta.url), { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) for (const name of Object.keys(found)) if (readFileSync(`${fileURLToPath(new URL(dir, import.meta.url))}${f}`, "utf8").includes(`<${name}`)) found[name].push(f);
  }
  expect(found).toEqual(users);
  for (const file of ["./codeTaskChoice.ts", "./codeTaskSpoken.ts", "../components/CodeTaskPicker.tsx", "../components/CodeTaskMachineLine.tsx"]) {
    expect(readFileSync(new URL(file, import.meta.url), "utf8")).not.toMatch(/fetch\(|apiFetch|\bapi\.|import \{[^}]*\} from "[^"]*\/api"/);
  }
});
