import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { getPalette } from "./palette";

type Props = Record<string, unknown>;
type Element = { type: string; props: Props; children: unknown[] };
type Style = Record<string, unknown>;
type ColorMode = Parameters<typeof getPalette>[0];
type StyleCallback = (state: { pressed: boolean }) => unknown;
const repo = new URL("../", import.meta.url);
const interopRoot = new URL("node_modules/react-native-css-interop/src/", repo);

function parse(path: string, root = repo) {
  const text = readFileSync(new URL(path, root), "utf8");
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function functionSource(path: string, name: string, root = repo) {
  const source = parse(path, root);
  const fn = source.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!fn) throw new Error(`Missing actual function: ${path}#${name}`);
  return fn.getText(source).replace(/^export (?:default )?/, "");
}

function compile(text: string) {
  return ts.transpileModule(text, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      jsxFactory: "element",
      jsxFragmentFactory: "Fragment",
    },
  }).outputText;
}

// Execute the installed runtime's actual JSX dispatch and inline-style
// collection/application functions. This is NOT a native renderer: hooks,
// class rules, opaque styles and animations are outside this Node-only tier.
// In particular, do not resolve a style callback before it crosses interop:
// doing that would hide the production bug this test is meant to catch.
const runtimeSource = compile([
  functionSource("runtime/wrap-jsx.ts", "wrapJSX", interopRoot),
  functionSource("runtime/config.ts", "getNormalizeConfig", interopRoot),
  functionSource("runtime/config.ts", "parseNativeStyleToProp", interopRoot),
  functionSource("runtime/native/styles.ts", "getOpaqueStyles", interopRoot),
  functionSource("runtime/native/native-interop.ts", "collectInlineRules", interopRoot),
  functionSource("runtime/native/native-interop.ts", "applyRules", interopRoot),
  functionSource("shared.ts", "assignToTarget", interopRoot),
].join("\n"));

function runtime() {
  const map = new Map([["Pressable", "CssInteropPressable"]]);
  const api = runInNewContext(`${runtimeSource}\n({ wrapJSX, getNormalizeConfig, collectInlineRules, applyRules });`, {
    // Explicitly register this single native type instead of importing RN's
    // Flow/native modules. wrapJSX itself is the unmodified installed body.
    process: { env: { NODE_ENV: "production" } },
    require: () => undefined,
    interopComponents: map,
    maybeHijackSafeAreaProvider: (type: unknown) => type,
    opaqueStyles: new WeakMap(),
    StyleRuleSetSymbol: Symbol("StyleRuleSet"),
    PLACEHOLDER_SYMBOL: Symbol("Placeholder"),
    ShorthandSymbol: Symbol("Shorthand"),
  }) as {
    wrapJSX: (jsx: (type: string, props: Props | null, ...children: unknown[]) => Element) =>
      (type: string, props: Props | null, ...children: unknown[]) => Element;
    getNormalizeConfig: (mapping: Record<string, string>) => unknown[];
    collectInlineRules: (state: unknown, refs: unknown, target: unknown, effect: unknown, normal: unknown[], important: unknown[]) => void;
    applyRules: (state: { props: Props; config: unknown }, refs: unknown, normal: unknown[], delayed: unknown[]) => void;
  };
  const config = api.getNormalizeConfig({ className: "style" })[0];
  const element = api.wrapJSX((type, originalProps, ...children) => {
    const props = originalProps ?? {};
    if (type !== "CssInteropPressable") return { type, props, children };
    const normal: unknown[] = [];
    api.collectInlineRules({}, {}, props.style, {}, normal, []);
    const state = { props: {}, config };
    api.applyRules(state, {}, normal, []);
    return { type: "Pressable", props: { ...props, ...state.props }, children };
  });
  return { element };
}

function flattenStyle(value: unknown): Style {
  if (Array.isArray(value)) return Object.assign({}, ...value.map(flattenStyle));
  return value && typeof value === "object" ? value as Style : {};
}

function nativeStyle(node: Element, pressed = false) {
  // RN Pressable, not interop, owns evaluation of the functional style.
  const style = node.props.style;
  return flattenStyle(typeof style === "function" ? (style as StyleCallback)({ pressed }) : style);
}

function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  const node = value as Element;
  return [node, ...node.children.flatMap(elements)];
}

const buttonCode = compile(functionSource("components/Button.tsx", "Button"));
const oauthSource = parse("components/OAuthButtonRow.tsx");
const stylesDeclaration = oauthSource.statements.find(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(declaration => declaration.name.getText(oauthSource) === "styles"));
if (!stylesDeclaration) throw new Error("Actual OAuth styles declaration is missing");
const providerCode = compile(`${stylesDeclaration.getText(oauthSource)}\n${functionSource("components/OAuthButtonRow.tsx", "ProviderButton")}`);

function renderButton(mode: ColorMode, props: Props = {}) {
  const { element } = runtime();
  const onPress = vi.fn();
  const impactAsync = vi.fn(async () => {});
  const render = runInNewContext(`${buttonCode}\nButton;`, {
    element,
    Fragment: "Fragment",
    Pressable: "Pressable", View: "View", Text: "Text", Icon: "Icon", ActivityIndicator: "ActivityIndicator",
    useTheme: () => ({ colors: getPalette(mode) }),
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
    Platform: { OS: "android" },
    Haptics: { impactAsync, ImpactFeedbackStyle: { Light: "light" } },
  }) as (props: Props) => Element;
  const tree = render({ children: "Giriş yap", onPress, ...props });
  return { tree, nodes: elements(tree), onPress, impactAsync };
}

describe("installed NativeWind Pressable runtime regression sensitivity", () => {
  it("reproduces the unprotected callback erasure, without invoking it early", () => {
    const { element } = runtime();
    let callbackCalls = 0;
    // Use a plain source-like function: vi.fn has enumerable spy fields,
    // which would themselves be copied by the buggy object spread.
    const callback = () => { callbackCalls++; return { backgroundColor: "#2b2c29" }; };
    const onPress = vi.fn();
    const tree = element("Pressable", { style: callback, onPress, accessibilityRole: "button" });
    expect(nativeStyle(tree)).toEqual({});
    expect(callbackCalls).toBe(0);
    expect(tree.props.onPress).toBe(onPress);
    expect(tree.props.accessibilityRole).toBe("button");
  });

  it("keeps actual opt-out callback identity and removes only the interop marker", () => {
    const { element } = runtime();
    const callback = vi.fn(({ pressed }) => ({ opacity: pressed ? 0.8 : 1 }));
    const tree = element("Pressable", { cssInterop: false, style: callback });
    expect(tree.props.style).toBe(callback);
    expect(tree.props).not.toHaveProperty("cssInterop");
    expect(callback).not.toHaveBeenCalled();
    expect(nativeStyle(tree)).toEqual({ opacity: 1 });
    expect(nativeStyle(tree, true)).toEqual({ opacity: 0.8 });
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it("retains default interop for ordinary static inline styles", () => {
    const { element } = runtime();
    expect(nativeStyle(element("Pressable", { style: { backgroundColor: "#2b2c29", minHeight: 44 } })))
      .toEqual({ backgroundColor: "#2b2c29", minHeight: 44 });
  });
});

const modes = ["light", "dark"] as const;
const variants = ["primary", "ghost", "danger"] as const;
const states = ["idle", "pressed", "disabled", "loading"] as const;
for (const mode of modes) for (const variant of variants) {
  describe(`actual shared Button ${mode}/${variant}`, () => {
    for (const state of states) for (const fullWidth of [false, true]) {
      it(`${state}, fullWidth=${fullWidth}: keeps native paint, geometry and action contract`, () => {
        const disabled = state === "disabled", loading = state === "loading", pressed = state === "pressed";
        const colors = getPalette(mode);
        const { tree, nodes, onPress, impactAsync } = renderButton(mode, {
          variant, disabled, loading, fullWidth, style: { marginTop: 8 },
          icon: fullWidth ? "check" : undefined, iconRight: "arrow_forward",
        });
        expect(typeof tree.props.style).toBe("function");
        expect(nativeStyle(tree, pressed)).toMatchObject({
          backgroundColor: variant === "primary" ? colors.buttonPrimary : colors.surface,
          borderColor: variant === "primary" ? colors.buttonPrimary : variant === "danger" ? colors.danger : colors.glassBorder,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
          borderWidth: 1, borderRadius: 12, overflow: "hidden",
          alignSelf: fullWidth ? "stretch" : "flex-start", marginTop: 8,
        });
        expect(flattenStyle(nodes.find(node => node.type === "View")?.props.style)).toMatchObject({
          minHeight: 44, paddingVertical: 12, flexDirection: "row", alignItems: "center",
        });
        const tone = variant === "primary" ? colors.onPrimary : variant === "danger" ? colors.danger : colors.textPrimary;
        const label = nodes.find(node => node.type === "Text");
        const spinner = nodes.find(node => node.type === "ActivityIndicator");
        if (loading) {
          expect(spinner?.props.color).toBe(tone);
          expect(label).toBeUndefined();
        } else {
          expect(flattenStyle(label?.props.style).color).toBe(tone);
          expect(label?.children).toContain("Giriş yap");
          expect(nodes.filter(node => node.type === "Icon")).toHaveLength(fullWidth ? 2 : 1);
          expect(spinner).toBeUndefined();
        }
        expect(tree.props).toMatchObject({
          disabled: disabled || loading, accessibilityRole: "button", accessibilityLabel: "Giriş yap",
          accessibilityState: { disabled: disabled || loading, busy: loading },
        });
        expect(tree.props).not.toHaveProperty("cssInterop");
        (tree.props.onPress as () => void)();
        expect(onPress).toHaveBeenCalledTimes(disabled || loading ? 0 : 1);
        expect(impactAsync).toHaveBeenCalledTimes(disabled || loading ? 0 : 1);
      });
    }
  });
}

it("keeps caller style precedence and custom accessibility text", () => {
  const { tree } = renderButton("light", {
    style: { backgroundColor: "#123456", marginTop: 17 },
    accessibilityLabel: "Submit credentials", accessibilityHint: "Signs in",
  });
  expect(nativeStyle(tree)).toMatchObject({ backgroundColor: "#123456", marginTop: 17 });
  expect(tree.props).toMatchObject({ accessibilityLabel: "Submit credentials", accessibilityHint: "Signs in" });
});

it.each(["idle", "pressed", "loading"])("actual ProviderButton preserves %s paint and geometry", state => {
  const { element } = runtime();
  const render = runInNewContext(`${providerCode}\nProviderButton;`, {
    element, Fragment: "Fragment", StyleSheet: { create: (styles: unknown) => styles }, Platform: { OS: "android" },
    Pressable: "Pressable", View: "View", Text: "Text", ActivityIndicator: "ActivityIndicator",
  }) as (props: Props) => Element;
  const tree = render({ label: "Continue", background: "#1f2328", textColor: "#fff", loading: state === "loading", onPress: vi.fn(), icon: "icon" });
  expect(typeof tree.props.style).toBe("function");
  expect(nativeStyle(tree, state === "pressed")).toMatchObject({
    height: 50, borderRadius: 12, flexDirection: "row", alignItems: "center",
    backgroundColor: "#1f2328", opacity: state === "pressed" ? 0.8 : 1,
  });
  expect(tree.props).toMatchObject({ accessibilityRole: "button", accessibilityLabel: "Continue", disabled: state === "loading" });
});

const expectedSites: Record<string, number> = {
  "app/(tabs)/approvals.tsx": 4, "app/(tabs)/companies.tsx": 3, "app/(tabs)/index.tsx": 4,
  "app/(tabs)/more.tsx": 1, "app/(tabs)/workflows.tsx": 2, "app/_layout.tsx": 1,
  "app/companion/[id].tsx": 3, "app/companion/index.tsx": 1, "app/risks/index.tsx": 2,
  "app/runs/[id].tsx": 2, "app/settings/index.tsx": 3, "app/settings/language.tsx": 1,
  "app/settings/plans.tsx": 4, "components/AiDisclosureLink.tsx": 1,
  "components/BackButton.tsx": 1, "components/Button.tsx": 1, "components/CompanyRow.tsx": 1,
  "components/EmailVerifyBanner.tsx": 1, "components/MoreRow.tsx": 1,
  "components/OAuthButtonRow.tsx": 1, "components/PipelineRow.tsx": 1,
};

function tsxFiles(directory: string): string[] {
  return readdirSync(fileURLToPath(new URL(`${directory}/`, repo)), { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? tsxFiles(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

it("guards every inline-only callback Pressable against this runtime regression", () => {
  const observed: Record<string, number> = {};
  for (const path of [...tsxFiles("app"), ...tsxFiles("components")].sort()) {
    const source = parse(path);
    function visit(node: ts.Node) {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === "Pressable") {
        const attrs = node.attributes.properties;
        const attribute = (name: string) => attrs.find((attr): attr is ts.JsxAttribute => ts.isJsxAttribute(attr) && attr.name.getText(source) === name);
        const style = attribute("style")?.initializer;
        if (style && ts.isJsxExpression(style) && style.expression && ts.isArrowFunction(style.expression)) {
          observed[path] = (observed[path] ?? 0) + 1;
          expect(attribute("className"), path).toBeUndefined();
          expect(attrs.some(ts.isJsxSpreadAttribute), path).toBe(false);
          const optOut = attribute("cssInterop")?.initializer;
          expect(optOut && ts.isJsxExpression(optOut) && optOut.expression?.kind === ts.SyntaxKind.FalseKeyword, path).toBe(true);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(observed).toEqual(expectedSites);
  expect(Object.values(observed).reduce((sum, count) => sum + count, 0)).toBe(39);
});
