import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import type { ActivityLog } from "./api";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { setLocale, t } from "./i18n";
import { colors, describeAction, iconForAction } from "./theme";
import { timeAgo } from "./timeAgo";

type Props = Record<string, any>;
type Node = { type: string; props: Props; children: unknown[]; key?: string };
type Component = (props: Props) => Node;
const source = readFileSync(new URL("../components/ActivityRow.tsx", import.meta.url), "utf8");
const scales = [1, 1.5, 3.571, 1.5, 1, 1];
const locales = ["tr", "ar"] as const;
const privateTarget = "cmpfgq1sm0005pc01v0pqq5kf";
const logs: readonly ActivityLog[] = Object.freeze([
  Object.freeze({
    id: "first-log", action: "auth.login", actor: "Original Actor",
    payload: Object.freeze({ target: privateTarget }), createdAt: "2026-09-08T03:00:00Z",
  }),
  Object.freeze({
    id: "second-log", action: "run.completed", actor: "Original Actor",
    payload: Object.freeze({ target: "Helio Skincare" }), createdAt: "2026-09-08T00:00:00Z",
  }),
]);

function compile(text: string) {
  const file = ts.createSourceFile("fixture.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const functions = file.statements.filter((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === "ActivityRow");
  expect(functions).toHaveLength(1);
  return ts.transpileModule(functions[0].getText(file), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React, jsxFactory: "element",
    },
  }).outputText;
}
const compiled = compile(source);

function element(type: string | Component, props: Props | null, ...children: unknown[]): Node {
  const { key, ...rest } = props ?? {};
  const identity = key == null ? {} : { key: String(key) };
  if (typeof type === "function") {
    return { type: type.name, props: rest, children: [type({ ...rest, children })], ...identity };
  }
  return { type, props: rest, children, ...identity };
}
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as Node;
  return [node, ...node.children.flatMap(nodes)];
}
function content(tree: unknown): string {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(content).join("");
  if (!tree || typeof tree !== "object" || !("children" in tree)) return "";
  return (tree as Node).children.map(content).join("");
}
function actionText(row: Node) {
  const matches = nodes(row).filter(node => node.type === "Text" && node.props.numberOfLines === 1);
  expect(matches).toHaveLength(1);
  return matches[0];
}
function withoutActionKey(tree: unknown): unknown {
  if (Array.isArray(tree)) return tree.map(withoutActionKey);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return tree;
  const node = tree as Node;
  const copy = { ...node, children: node.children.map(withoutActionKey) };
  if (node.type === "Text" && node.props.numberOfLines === 1) delete copy.key;
  return copy;
}
function renderRows(fontScale: number, platform = "ios", code = compiled, entries = logs) {
  const dimensions = vi.fn(() => ({ width: 390, height: 844, scale: 3, fontScale }));
  const time = vi.fn(timeAgo);
  const component = runInNewContext(code + "\nActivityRow;", {
    exports: {}, element, Text: "Text", View: "View", Icon: "Icon",
    useTheme: () => ({ colors }), useWindowDimensions: dimensions, Platform: { OS: platform },
    describeAction, iconForAction, timeAgo: time,
  }, { timeout: 1000 }) as Component;
  return {
    rows: entries.map((log, i) => element(component, { key: log.id, log, isLast: i === entries.length - 1 })),
    dimensions, time,
  };
}
function assertKeys(rows: Node[], fontScale: number) {
  for (const row of rows) {
    const action = actionText(row);
    expect(action.key).toBe("activity-copy-" + fontScale);
    expect(action.props.key).toBeUndefined();
    expect(nodes(row).filter(node => node.key !== undefined)).toEqual([row, action]);
    expect(row.key).toBe(row.props.log.id);
    expect(row.children[0]).toMatchObject({ type: "View" });
  }
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-09T00:00:00Z"));
  setLocale("tr", { persist: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  setLocale("tr", { persist: false });
});

describe("ActivityRow action Text font-scale invalidation", () => {
  it.each(locales.flatMap(locale => ["ios", "android", "web"].map(platform => ({ locale, platform }))))(
    "$locale/$platform changes only action Text keys across live scale changes",
    ({ locale, platform }) => {
      setLocale(locale, { persist: false });
      const unchangedLogs = JSON.stringify(logs);
      let baseline: unknown;
      let previousKeys: (string | undefined)[] | undefined;
      for (const fontScale of scales) {
        const rendered = renderRows(fontScale, platform);
        assertKeys(rendered.rows, fontScale);
        expect(rendered.dimensions).toHaveBeenCalledTimes(2);
        expect(rendered.time.mock.calls).toEqual(logs.map(log => [log.createdAt]));
        expect(rendered.rows.map(row => row.key)).toEqual(["first-log", "second-log"]);
        rendered.rows.forEach((row, i) => {
          const log = logs[i], action = actionText(row);
          expect(row.props.log).toBe(log);
          expect(row.props.isLast).toBe(i === 1);
          expect((row.children[0] as Node).props.style).not.toHaveProperty("borderBottomWidth");
          expect(action.props.style).toEqual({ fontSize: 13, fontFamily: "Inter_400Regular" });
          expect(action.children).toHaveLength(3);
          expect(content(action)).toBe(describeAction(log.action).verb + "  " + (i === 0 ? "" : "Helio Skincare"));
          expect(content(action)).toContain(t(i === 0 ? "action.signedIn" : "action.completed"));
          expect(content(row)).not.toContain(privateTarget);
          const icon = nodes(row).find(node => node.type === "Icon")!;
          expect(icon.props).toEqual({ name: iconForAction(log.action), size: 15, color: describeAction(log.action).tone });
          const timestamp = nodes(row).filter(node => node.type === "Text").at(-1)!;
          expect(timestamp.key).toBeUndefined();
          expect(content(timestamp)).toBe(timeAgo(log.createdAt));
          expect(timestamp.props.style).toEqual({ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular" });
        });
        const stable = withoutActionKey(rendered.rows);
        if (baseline === undefined) baseline = stable;
        else expect(stable).toEqual(baseline);
        const keys = rendered.rows.map(row => actionText(row).key);
        if (previousKeys && fontScale === 1 && previousKeys[0] === "activity-copy-1") expect(keys).toEqual(previousKeys);
        previousKeys = keys;
      }
      expect(JSON.stringify(logs)).toBe(unchangedLogs);
    },
  );

  it.each([
    { name: "private payload target", payload: { target: privateTarget }, actor: "Actor", expected: "" },
    { name: "named payload target", payload: { target: "Acme İletişim" }, actor: "Actor", expected: "Acme İletişim" },
    { name: "actor fallback", payload: {}, actor: "Original Actor", expected: "Original Actor" },
    { name: "private actor fallback", payload: {}, actor: privateTarget, expected: "" },
    { name: "empty payload target", payload: { target: null }, actor: "Actor", expected: "" },
    { name: "numeric payload target", payload: { target: 42 }, actor: "Actor", expected: "42" },
  ])("preserves $name without mutating log data", ({ payload, actor, expected }) => {
    const log = Object.freeze({ ...logs[1], payload: Object.freeze(payload), actor });
    for (const locale of locales) {
      setLocale(locale, { persist: false });
      for (const fontScale of [1, 3.571, 1]) {
        const { rows } = renderRows(fontScale, "ios", compiled, [log]);
        expect(content(actionText(rows[0]))).toBe(t("action.completed") + "  " + expected);
        expect(rows[0].props.log).toBe(log);
        expect(log.payload).toEqual(payload);
      }
    }
  });

  it("rejects removal of the key from the actual component fixture", () => {
    const missingKey = source.replace(/^\s+key=.*activity-copy.*\n/m, "\n");
    expect(missingKey).not.toBe(source);
    const { rows } = renderRows(3.571, "ios", compile(missingKey));
    expect(() => assertKeys(rows, 3.571)).toThrow();
  });
});
