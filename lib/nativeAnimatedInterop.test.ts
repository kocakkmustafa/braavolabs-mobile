import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { mountScreen } from "./screenMount";
import { useRevealAboveKeyboard } from "./useRevealAboveKeyboard";

// Only for the keyboard hook below; the React Native code under test is read from its own files.
const phone = vi.hoisted(() => ({ input: undefined as unknown }));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, Keyboard: { isVisible: () => false },
  TextInput: { State: { currentlyFocusedInput: () => phone.input } } }));

const require = createRequire(import.meta.url);
const React = require("react") as typeof import("react");
const expoTransform = require("@expo/metro-config/build/babel-transformer").transform;
const generate = require("@babel/generator").default;
const repo = new URL("../", import.meta.url);
const interopRoot = new URL("node_modules/react-native-css-interop/src/", repo);
type Props = Record<string, any>;
type Element = { type: any; props: Props };

function parse(path: string, root = repo) {
  return ts.createSourceFile(path, readFileSync(new URL(path, root), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function declaration(path: string, name: string, root = interopRoot) {
  const source = parse(path, root);
  const node = source.statements.find(node =>
    (ts.isFunctionDeclaration(node) && node.name?.text === name)
    || (ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(source) === name)));
  if (!node) throw new Error(`Missing actual declaration: ${path}#${name}`);
  return node.getText(source).replace(/^export (?:default )?/, "");
}

function moduleBody(path: string) {
  const source = parse(path, interopRoot);
  return source.statements.filter(node => !ts.isImportDeclaration(node))
    .map(node => node.getText(source).replace(/^export (?:default )?/, "")).join("\n");
}

function compile(source: string) {
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" },
  }).outputText;
}

// Bare Babel may lower Flow components to React-18 forwardRef and hide the
// bug. Use Expo's actual Hermes parser, which targets React 19 like the HBC.
function rn(path: string) {
  const filename = fileURLToPath(new URL(`node_modules/react-native/${path}`, repo));
  const { ast } = expoTransform({ filename, src: readFileSync(filename, "utf8"), options: {
    projectRoot: fileURLToPath(repo), platform: "ios", dev: false, type: "module",
    hermesParser: true, experimentalImportSupport: true,
    customTransformOptions: { engine: "hermes", routerRoot: "app" },
  } });
  return ast.program.body as any[];
}

function rnDeclaration(body: any[], name: string) {
  for (const exported of body) {
    const node = exported.declaration ?? exported;
    if (node.type === "FunctionDeclaration" && node.id?.name === name) return generate(node).code;
    if (node.type === "VariableDeclaration") {
      const item = node.declarations.find((item: any) => item.id?.name === name);
      if (item) return `var ${generate(item).code};`;
    }
  }
  throw new Error(`Missing transformed RN declaration: ${name}`);
}

// RN 0.88 destructures the ref and rest props natively, so the Babel rest-helper
// constant "_excluded" may not exist; the component body is still required.
function optionalRnDeclaration(body: any[], name: string, find: typeof rnDeclaration = rnDeclaration) {
  try { return find(body, name); } catch (error) {
    // Only a genuinely absent declaration is tolerated; any other failure must surface.
    if (error instanceof Error && error.message === `Missing transformed RN declaration: ${name}`) return "";
    throw error;
  }
}

const viewModule = rn("Libraries/Components/View/View.js");
const imageModule = rn("Libraries/Image/Image.ios.js");
const scrollModule = rn("Libraries/Components/ScrollView/ScrollView.js");
const animatedModule = rn("Libraries/Animated/createAnimatedComponent.js");
const mergeModule = rn("Libraries/Utilities/useMergeRefs.js");
const refEffectModule = rn("Libraries/Utilities/useRefEffect.js");
const runtimeCode = compile([
  moduleBody("shared.ts"), moduleBody("runtime/observable.ts"), moduleBody("runtime/config.ts"),
  moduleBody("runtime/native/native-interop.ts"),
  declaration("runtime/native/styles.ts", "getOpaqueStyles"),
  declaration("runtime/native/resolve-value.ts", "getTarget"),
  declaration("runtime/native/unwrap-components.ts", "getComponentType"),
  declaration("runtime/native/api.ts", "cssInterop"),
  declaration("runtime/wrap-jsx.ts", "wrapJSX"),
  declaration("runtime/native/render-component.tsx", "renderComponent"),
].join("\n"));

// Actual RN/interop function bodies and normalized styles execute here. Only
// hook scheduling, CSS class lookup, AnimatedProps and native hosts are bounded
// stand-ins: this proves ref dispatch/lifecycle, not native frames or UI paint.
function runtime() {
  const animationRef = vi.fn();
  const normalizedMappings: unknown[] = [];
  const getStyle = vi.fn(() => undefined);
  const hooks = {
    useContext: () => ({}), useState: (value: unknown) => [value, () => undefined],
    useMemo: (factory: () => unknown) => factory(), useEffect: () => undefined,
    useCallback: (callback: unknown) => callback, useRef: (value: unknown) => ({ current: value }),
    useReducer: (reducer: unknown, input: unknown, init: (input: unknown) => unknown) => [init(input), () => undefined],
  };
  const context: Props = {
    ...hooks, React, console, process: { env: { NODE_ENV: "test" } },
    // Never import the native runtime or Reanimated in this Node-only tier.
    require: (name: string) => { throw new Error(`Unexpected native import: ${name}`); },
    Symbol, Map, Set, Object, ForwardRefSymbol: Symbol.for("react.forward_ref"),
    forwardRef: React.forwardRef, createElement: React.createElement,
    interopComponents: new Map(), maybeHijackSafeAreaProvider: (type: unknown) => type,
    VariableContext: {}, containerContext: {}, opaqueStyles: new WeakMap(), getStyle,
    ShorthandSymbol: Symbol("Shorthand"), UpgradeState: { NONE: 0, SHOULD_UPGRADE: 1, UPGRADED: 2, WARNED: 3 },
    createAnimatedPropsHook: () => (props: Props) => [props, animationRef],
    composeStyles: (style: unknown, passthrough: unknown) => passthrough ? [style, passthrough] : style,
  };
  for (const body of [viewModule, imageModule, scrollModule, animatedModule, mergeModule, refEffectModule]) {
    for (const node of body) if (node.type === "ImportDeclaration" && node.source.value.startsWith("@babel/runtime/")) {
      for (const specifier of node.specifiers) context[specifier.local.name] = require(node.source.value);
    }
  }
  const vm = createContext(context);
  runInContext([
    rnDeclaration(viewModule, "View"), rnDeclaration(imageModule, "BaseImage"),
    rnDeclaration(scrollModule, "ScrollViewWrapper"), optionalRnDeclaration(animatedModule, "_excluded"),
    rnDeclaration(animatedModule, "unstable_createAnimatedComponentWithAllowlist"),
    rnDeclaration(mergeModule, "useMergeRefs"), rnDeclaration(refEffectModule, "useRefEffect"),
    runtimeCode,
    "this.api = { View, Image: BaseImage, ScrollView: ScrollViewWrapper, wrapJSX, cssInterop, getNormalizeConfig, getComponentType, unstable_createAnimatedComponentWithAllowlist };",
  ].join("\n"), vm);
  const api = context.api;
  const element = api.wrapJSX(React.createElement) as (type: any, props: Props, ...children: any[]) => Element;
  context.element = context._jsx = element;
  for (const [type, mapping] of [
    [api.View, { className: "style" }], [api.Image, { className: "style" }],
    [api.ScrollView, { className: "style", contentContainerClassName: "contentContainerStyle" }],
  ]) {
    normalizedMappings.push(api.getNormalizeConfig(mapping));
    api.cssInterop(type, mapping);
  }
  const createAnimatedComponent = (type: unknown) => api.unstable_createAnimatedComponentWithAllowlist(type, null);
  const Animated = { createAnimatedComponent, View: createAnimatedComponent(api.View), Image: createAnimatedComponent(api.Image) };
  Object.assign(context, { Animated, View: api.View, Image: api.Image });

  function mount(tree: Element) {
    const chain: any[] = [];
    let node = tree;
    for (let depth = 0; depth < 12; depth++) {
      chain.push(node.type);
      if ([api.View, api.Image, api.ScrollView].includes(node.type)) {
        const instance = { nativeTag: 104, scrollToEnd: vi.fn() };
        const ref = node.props.ref;
        if (typeof ref === "function") ref(instance);
        else if (ref) ref.current = instance;
        return { node, chain, instance, unmount: () => {
          if (typeof ref === "function") ref(null);
          else if (ref) ref.current = null;
        } };
      }
      if (typeof node.type === "function") node = node.type(node.props);
      else if (node.type?.$$typeof === Symbol.for("react.forward_ref")) {
        const { ref, ...props } = node.props;
        node = node.type.render(props, ref);
      } else throw new Error("Unexpected component boundary");
    }
    throw new Error("Unexpected wrapper depth");
  }

  function adapters() {
    const source = parse("components/NativeAnimated.tsx");
    const code = compile(source.statements.filter(node => !ts.isImportDeclaration(node))
      .map(node => node.getText(source).replace(/^export /, "")).join("\n"));
    return runInContext(`${code}\n({ AnimatedView, AnimatedImage });`, vm) as Props;
  }

  return { ...api, Animated, element, mount, adapters, animationRef, normalizedMappings, getStyle };
}

const expectedSites: Record<string, { AnimatedView?: number; AnimatedImage?: number }> = {
  "components/DrawerHost.tsx": { AnimatedView: 2 }, "components/Skeleton.tsx": { AnimatedView: 1 },
  "components/Toggle.tsx": { AnimatedView: 2 }, "components/StatusDot.tsx": { AnimatedView: 1 },
  "components/ThinkingCoin.tsx": { AnimatedImage: 1 }, "app/analytics/index.tsx": { AnimatedView: 1 },
  "app/risks/index.tsx": { AnimatedView: 1 }, "app/workflows/[id].tsx": { AnimatedView: 2 },
};

function openings(path: string) {
  const source = parse(path);
  const nodes: (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) nodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { source, nodes };
}

function siteComponent(path: string, rt: ReturnType<typeof runtime>, index = 0) {
  const { source, nodes } = openings(path);
  const site = nodes.filter(node => /^(Animated\.(View|Image)|AnimatedView|AnimatedImage)$/.test(node.tagName.getText(source)))[index];
  if (!site) throw new Error(`Missing animated site ${path}:${index}`);
  const name = site.tagName.getText(source);
  return name === "Animated.View" ? rt.Animated.View : name === "Animated.Image" ? rt.Animated.Image : rt.adapters()[name];
}

describe("actual Expo React-19 and normalized interop sensitivity", () => {
  it("uses the function ref-prop path and real normalized inline mappings", () => {
    const rt = runtime();
    expect(rt.getComponentType(rt.View)).toBe("function");
    expect(rt.View.$$typeof).toBeUndefined();
    expect(rt.getComponentType(rt.Image)).toBe("function");
    expect(rt.getComponentType(rt.ScrollView)).toBe("function");
    expect(rt.normalizedMappings[0]).toMatchObject([{ source: "className", target: ["style"], inlineProp: "style" }]);
    expect(generate({ type: "Program", body: animatedModule }).code).toContain("react-native-css-interop/jsx-runtime");
  });

  it.each([false, true])("proves ordinary Animated.View still loses both refs with outer opt-out=%s", optOut => {
    const rt = runtime(), caller = vi.fn();
    const mounted = rt.mount(rt.element(rt.Animated.View, { ...(optOut ? { cssInterop: false } : {}), ref: caller,
      style: { opacity: 0.75, transform: [{ translateX: 0 }] } }));
    expect(rt.animationRef).not.toHaveBeenCalled();
    expect(caller).not.toHaveBeenCalled();
    expect(mounted.node.props.style).toEqual({ opacity: 0.75, transform: [{ translateX: 0 }] });
  });

  it("retains ordinary interop style processing instead of disabling the map", () => {
    const rt = runtime();
    const mounted = rt.mount(rt.element(rt.View, { className: "fixture-class", style: [{ opacity: 0.3 }, { width: 44 }] }));
    expect(rt.getStyle).toHaveBeenCalledWith("fixture-class", expect.anything());
    expect(mounted.node.props).not.toHaveProperty("className");
    expect(mounted.node.props.style).toEqual({ opacity: 0.3, width: 44 });
  });
});

for (const [path, counts] of Object.entries(expectedSites)) {
  const count = (counts.AnimatedView ?? 0) + (counts.AnimatedImage ?? 0);
  for (let index = 0; index < count; index++) it(`${path} site ${index}: attaches native and caller refs with unchanged props`, () => {
    const rt = runtime(), caller = vi.fn();
    const style = { opacity: 0.75, transform: [{ translateX: 0 }] }, children = React.createElement("fixture-child");
    const onLayout = vi.fn(), source = { uri: "local-fixture" };
    const mounted = rt.mount(rt.element(siteComponent(path, rt, index), { ref: caller, style, children, onLayout,
      pointerEvents: "auto", accessibilityLabel: "native target", source, cssInterop: true }));
    expect(rt.animationRef).toHaveBeenCalledExactlyOnceWith(mounted.instance);
    expect(caller).toHaveBeenCalledExactlyOnceWith(mounted.instance);
    expect(mounted.node.props.style).toBe(style);
    expect(mounted.node.props.children).toBe(children);
    expect(mounted.node.props.source).toBe(source);
    expect(mounted.node.props.onLayout).toBe(onLayout);
    expect(mounted.node.props.pointerEvents).toBe("auto");
    expect(mounted.node.props.accessibilityLabel).toBe("native target");
    expect(mounted.node.props).not.toHaveProperty("cssInterop");
    expect(mounted.chain.filter((type: unknown) => [rt.View, rt.Image].includes(type))).toHaveLength(1);
    expect(mounted.chain).toHaveLength(3); // Animated -> forwardRef -> existing native host; no layout node.
    mounted.unmount();
    expect(rt.animationRef).toHaveBeenLastCalledWith(null);
    expect(caller).toHaveBeenLastCalledWith(null);
  });
}

it.each(["AnimatedView", "AnimatedImage"])("%s preserves object refs and callback cleanup on unmount", name => {
  const rt = runtime(), ref = { current: null as unknown };
  const component = rt.adapters()[name];
  const first = rt.mount(rt.element(component, { ref, style: { opacity: 1 } }));
  expect(ref.current).toBe(first.instance);
  first.unmount();
  expect(ref.current).toBeNull();
  const cleanup = vi.fn(), caller = vi.fn(() => cleanup);
  const second = rt.mount(rt.element(component, { ref: caller }));
  expect(caller).toHaveBeenCalledExactlyOnceWith(second.instance);
  second.unmount();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(caller).toHaveBeenCalledTimes(1); // React-19 cleanup replaces a null callback.
});

it("keeps chat's existing ref-bearing ScrollView attached without changing scroll behavior", () => {
  const rt = runtime(), { source, nodes } = openings("app/chat/index.tsx");
  const node = nodes.find(node => node.tagName.getText(source) === "ScrollView" && node.attributes.properties.some(attr =>
    ts.isJsxAttribute(attr) && attr.name.getText(source) === "ref"));
  expect(node).toBeDefined();
  const attrs = node!.attributes.properties;
  const optOut = attrs.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "cssInterop");
  const ref = { current: null as any };
  const mounted = rt.mount(rt.element(rt.ScrollView, { ref, contentContainerStyle: { gap: 18 },
    ...(optOut && optOut.getText(source) === "cssInterop={false}" ? { cssInterop: false } : {}) }));
  expect(ref.current).toBe(mounted.instance);
  ref.current.scrollToEnd({ animated: true });
  expect(mounted.instance.scrollToEnd).toHaveBeenCalledExactlyOnceWith({ animated: true });
  mounted.unmount();
  expect(ref.current).toBeNull();
  expect(source.text).toContain("requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }))");
});

describe("the section above the keyboard (useRevealAboveKeyboard) on the real ScrollView and View", () => {
  type Reveal = ReturnType<typeof useRevealAboveKeyboard>;
  const layout = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } }) as any;

  /** The scroll view and the section as the screen writes them: which part of the hook they spread, and what else could undo it. */
  function site(path: string, tag: "ScrollView" | "View", part: "scroll" | "section") {
    const { source, nodes } = openings(path);
    const name = new RegExp(`\\b${part}: (\\w+)[^}]*\\} = useRevealAboveKeyboard\\(\\)`).exec(source.text)?.[1];
    const found = nodes.filter(node => node.tagName.getText(source) === tag && node.attributes.properties.some(attr =>
      ts.isJsxSpreadAttribute(attr) && attr.expression.getText(source) === name));
    expect(found, `${path}: ${tag} with the hook's ${part}`).toHaveLength(1);
    expect(found[0].attributes.properties.filter(ts.isJsxSpreadAttribute), path).toHaveLength(1);
    const own = found[0].attributes.properties.filter(ts.isJsxAttribute).map(attr => attr.name.getText(source));
    for (const lost of ["cssInterop", "ref", "onLayout", "onFocus", "onBlur", "onScrollBeginDrag", "className", "contentContainerClassName"]) expect(own, path).not.toContain(lost);
    return { node: found[0].parent, source };
  }
  /** The nearest real element around it; fragments and conditions add no layout. */
  function around(node: ts.Node): ts.Node {
    let up = node.parent;
    while (!ts.isJsxElement(up)) up = up.parent;
    return up;
  }

  it.each(["app/workflows/[id].tsx", "app/(auth)/login.tsx", "app/(auth)/register.tsx"])("%s spreads both parts, and the section is a direct child of the scroll content", path => {
    const scroll = site(path, "ScrollView", "scroll"), section = site(path, "View", "section");
    // The hook takes the section's onLayout y as its place in the content.
    expect(around(section.node).getStart(section.source)).toBe(scroll.node.getStart(scroll.source));
  });

  it("both refs arrive and the end of the section is scrolled to", () => {
    vi.useFakeTimers();
    let hook!: Reveal, screen: ReturnType<typeof mountScreen> | undefined;
    try {
      screen = mountScreen(() => React.createElement(function Probe() { hook = useRevealAboveKeyboard(); return null; }));
      const rt = runtime();
      const scroll = rt.mount(rt.element(rt.ScrollView, { ...hook.scroll })), section = rt.mount(rt.element(rt.View, { ...hook.section }));
      const scrollTo = vi.fn();
      // As on the device: the ref carries ScrollView's own methods, and its inner view has lost its ref.
      Object.assign(scroll.instance, { scrollTo, getInnerViewRef: () => null });
      expect(hook.scroll.ref.current).toBe(scroll.instance);
      expect(hook.section.ref.current).toBe(section.instance);
      phone.input = { measureLayout: (to: unknown, done: (x: number, y: number) => void) => { if (to === section.instance) done(0, 120); } };
      scroll.node.props.onLayout(layout(0, 619));
      section.node.props.onLayout(layout(220, 207));
      section.node.props.onFocus();
      scroll.node.props.onLayout(layout(0, 287)); // The figures of the emulator, 2026-12-22.
      vi.advanceTimersByTime(1000);
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 427 - 287, animated: true });
    } finally {
      screen?.unmount();
      phone.input = undefined;
      vi.useRealTimers();
    }
  });

  it("on Android React Native's own ScrollView loses the ref of its inner view, a View, so nothing may count on getInnerViewRef()", () => {
    const rt = runtime(), inner = vi.fn();
    expect(generate({ type: "Program", body: scrollModule }).code).toMatch(/_jsx\(NativeScrollContentView, \{[^}]*ref: this\._innerView\.getForwardingRef/);
    expect(readFileSync(new URL("node_modules/react-native/src/private/components/scrollview/VScrollViewNativeComponents.js", repo), "utf8"))
      .toMatch(/VScrollContentViewNativeComponent[^=]*=\s*Platform\.OS === 'android' \? View :/);
    rt.mount(rt.element(rt.View, { ref: inner, collapsable: false }));
    expect(inner).not.toHaveBeenCalled();
    for (const path of [...tsxFiles("app"), ...tsxFiles("components"), "lib/useRevealAboveKeyboard.ts"]) {
      expect(readFileSync(new URL(path, repo), "utf8"), path).not.toMatch(/\.getInnerViewRef\(|innerViewRef=/);
    }
  });

  it("every View, ScrollView, Text and Image with a written ref opts out, or the ref stays empty", () => {
    const refs: string[] = [];
    for (const path of [...tsxFiles("app"), ...tsxFiles("components")]) {
      const { source, nodes } = openings(path);
      for (const node of nodes) {
        const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
        if (!["View", "ScrollView", "Text", "Image"].includes(node.tagName.getText(source)) || !attrs.some(attr => attr.name.getText(source) === "ref")) continue;
        refs.push(path);
        expect(attrs.map(attr => attr.getText(source)), path).toContain("cssInterop={false}");
      }
    }
    expect(refs).toContain("components/DraftWorkflowStart.tsx");
    expect(refs).toContain("app/chat/index.tsx");
  });
});

function tsxFiles(directory: string): string[] {
  return readdirSync(fileURLToPath(new URL(`${directory}/`, repo)), { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? tsxFiles(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

it("guards the finite 10 View / 1 Image inventory without opting out className consumers", () => {
  const observed: typeof expectedSites = {};
  for (const path of [...tsxFiles("app"), ...tsxFiles("components")]) {
    const { source, nodes } = openings(path);
    const animatedAliases = source.statements.filter(ts.isImportDeclaration).flatMap(node => {
      if (!ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== "react-native") return [];
      const bindings = node.importClause?.namedBindings;
      return bindings && ts.isNamedImports(bindings) ? bindings.elements
        .filter(item => (item.propertyName ?? item.name).text === "Animated").map(item => item.name.text) : [];
    });
    for (const node of nodes) {
      const name = node.tagName.getText(source);
      expect(animatedAliases.some(alias => name === `${alias}.View` || name === `${alias}.Image`), `${path}: direct RN ${name}`).toBe(false);
      if (name !== "AnimatedView" && name !== "AnimatedImage") continue;
      observed[path] ??= {};
      observed[path][name] = (observed[path][name] ?? 0) + 1;
      expect(node.attributes.properties.some(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "className"), path).toBe(false);
      expect(node.attributes.properties.some(ts.isJsxSpreadAttribute), path).toBe(false);
      expect(source.statements.some(item => ts.isImportDeclaration(item) && ts.isStringLiteral(item.moduleSpecifier)
        && item.moduleSpecifier.text.endsWith("/NativeAnimated") && item.getText(source).includes(name)), path).toBe(true);
    }
  }
  expect(observed).toEqual(expectedSites);
});

describe("optionalRnDeclaration", () => {
  it("returns an empty string only when that declaration is missing", () => {
    const missing = (_body: any[], name: string): string => { throw new Error(`Missing transformed RN declaration: ${name}`); };
    expect(optionalRnDeclaration([], "_excluded", missing)).toBe("");
  });

  it("rethrows any other failure, including a missing message for another name", () => {
    const typeError = (): string => { throw new TypeError("boom"); };
    const otherName = (): string => { throw new Error("Missing transformed RN declaration: other"); };
    expect(() => optionalRnDeclaration([], "_excluded", typeError)).toThrow("boom");
    expect(() => optionalRnDeclaration([], "_excluded", otherName)).toThrow("other");
  });
});
