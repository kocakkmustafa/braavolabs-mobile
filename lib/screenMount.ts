/**
 * Test support: mounts a real screen with its real child components, hooks, store and effects in node, without a device
 * or a DOM. It drives React's own hook dispatcher, so component modules are used as they are. Host components (the
 * mocked react-native names, strings) stay leaves. This is not React Native mounting and proves nothing about layout.
 */
import * as React from "react";

type Hook = { value?: any; deps?: any[]; cleanup?: unknown; setter?: (next: any) => void; get?: () => unknown };
type Instance = { type: unknown; hooks: Hook[]; contexts: Map<unknown, unknown> };
export type Drawn = { type: string; props: Record<string, any>; children: (Drawn | string)[] };

const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as { H: unknown };
const FRAGMENT = Symbol.for("react.fragment");
const CONTEXT = Symbol.for("react.context");
const MEMO = Symbol.for("react.memo");
const FORWARD_REF = Symbol.for("react.forward_ref");
const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

export function mountScreen(root: () => React.ReactNode) {
  const instances = new Map<string, Instance>();
  let dirty = false, cursor = 0, unmounted = false;
  let current: Instance;
  let layout: (() => void)[] = [], passive: (() => void)[] = [];
  const hook = () => (current.hooks[cursor++] ??= {});

  const reducer = (reduce: (state: any, action: any) => any, initial: () => any) => {
    const h = hook();
    if (!h.setter) {
      h.value = initial();
      h.setter = action => {
        const next = reduce(h.value, action);
        if (!Object.is(next, h.value)) { h.value = next; dirty = true; }
      };
    }
    return [h.value, h.setter];
  };
  const memo = (make: () => unknown, deps?: any[]) => {
    const h = hook();
    if (!same(h.deps, deps)) { h.value = make(); h.deps = deps; }
    return h.value;
  };
  const effect = (queue: () => (() => void)[]) => (run: () => unknown, deps?: any[]) => {
    const h = hook();
    if (same(h.deps, deps)) return;
    h.deps = deps;
    queue().push(() => { if (typeof h.cleanup === "function") h.cleanup(); h.cleanup = run(); });
  };
  const dispatcher = {
    useState: (initial: any) => reducer((s, a) => (typeof a === "function" ? a(s) : a), () => (typeof initial === "function" ? initial() : initial)),
    useReducer: (reduce: any, arg: any, init?: any) => reducer(reduce, () => (init ? init(arg) : arg)),
    useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
    useMemo: memo,
    useCallback: (fn: unknown, deps?: any[]) => memo(() => fn, deps),
    useContext: (context: any) => (current.contexts.has(context) ? current.contexts.get(context) : context._currentValue),
    useEffect: effect(() => passive),
    useLayoutEffect: effect(() => layout),
    useInsertionEffect: effect(() => layout),
    useImperativeHandle: () => { hook(); },
    useDebugValue: () => {},
    useId: () => memo(() => "id", []),
    useSyncExternalStore: (subscribe: (cb: () => void) => () => void, read: () => unknown) => {
      const h = hook();
      h.get = read;
      h.value = read();
      effect(() => passive)(() => subscribe(() => { if (!Object.is(h.get!(), h.value)) dirty = true; }), [subscribe]);
      return h.value;
    },
  };

  function drawNode(node: any, path: string, contexts: Map<unknown, unknown>, seen: Set<string>): (Drawn | string)[] {
    if (node === null || node === undefined || typeof node === "boolean") return [];
    if (typeof node === "string" || typeof node === "number") return [String(node)];
    if (Array.isArray(node)) return node.flatMap((child, i) => drawNode(child, `${path}/${child?.key ?? i}`, contexts, seen));
    const { type, props } = node;
    if (type === FRAGMENT) return drawNode(props.children, `${path}/f`, contexts, seen);
    if (typeof type === "string") return [{ type, props, children: drawNode(props.children, `${path}/${type}`, contexts, seen) }];
    const kind = type?.$$typeof;
    if (kind === CONTEXT) return drawNode(props.children, `${path}/c`, new Map(contexts).set(type, props.value), seen);
    const render = kind === MEMO ? type.type : kind === FORWARD_REF ? (p: any) => type.render(p, null) : type;
    if (typeof render !== "function") throw new Error(`Cannot draw ${String(kind ?? type)} at ${path}`);
    const id = `${path}/${render.name}#${node.key ?? ""}`;
    let instance = instances.get(id);
    if (!instance || instance.type !== type) instances.set(id, instance = { type, hooks: [], contexts });
    instance.contexts = contexts;
    seen.add(id);
    current = instance;
    cursor = 0;
    const out = render(props);
    return drawNode(out, id, contexts, seen);
  }
  const release = (instance: Instance) => instance.hooks.forEach(h => { if (typeof h.cleanup === "function") h.cleanup(); });

  let tree: (Drawn | string)[] = [];
  function draw() {
    for (let pass = 0; pass < 50; pass++) {
      dirty = false;
      const seen = new Set<string>();
      const before = internals.H;
      internals.H = dispatcher;
      try { tree = drawNode(root(), "", new Map(), seen); } finally { internals.H = before; }
      for (const [id, instance] of instances) if (!seen.has(id)) { instances.delete(id); release(instance); }
      const queued = [...layout, ...passive];
      layout = []; passive = [];
      queued.forEach(run => run());
      if (!dirty) return;
    }
    throw new Error("The screen never settles");
  }
  const flat = (list: (Drawn | string)[]): Drawn[] => list.flatMap(n => (typeof n === "string" ? [] : [n, ...flat(n.children)]));
  const text = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(text).join(""));
  const all = () => { if (unmounted) throw new Error("Unmounted"); draw(); return flat(tree); };
  const button = (label: string) => all().find(n => n.type === "Pressable" && (n.props.accessibilityLabel === label || text(n) === label));
  draw();
  return {
    all,
    /** Every text line now on the screen. */
    texts: () => all().filter(n => n.type === "Text").map(text),
    button,
    /** A tap: refused when the control is missing or disabled, like on a device. */
    press: (label: string) => {
      const found = button(label);
      if (!found) throw new Error(`No button "${label}" in: ${all().filter(n => n.type === "Pressable").map(n => n.props.accessibilityLabel ?? text(n)).join(" | ")}`);
      if (found.props.disabled) throw new Error(`Button "${label}" is disabled`);
      found.props.onPress();
      draw();
    },
    /** Lets pending promises and zero-delay timers finish, then draws again. */
    settle: async () => { for (let i = 0; i < 6; i++) { await new Promise(done => setTimeout(done, 2)); draw(); } },
    unmount: () => { unmounted = true; instances.forEach(release); instances.clear(); },
  };
}
