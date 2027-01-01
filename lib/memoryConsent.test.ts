import { afterEach, expect, it, vi } from "vitest";
import { MEMORY_CONSENT_PREVIEW, memoryReview, type MemoryReview } from "./memoryConsent";
import { MemoryConsent } from "../components/MemoryConsent";

// 04:47 backend handoff, synthetic response only. No MAC creation or authorization.
const response = {
  version: "memory-consent.v1", expiresAtMs: 1800000000000, review: "a".repeat(64),
  item: { id: "m_demo", companyId: "c_demo", type: "SEMANTIC", content: "Synthetic note",
    confidence: 0.5, updatedAt: "2026-12-18T00:00:00.000Z" },
};
const company = { id: "c_demo", name: "Demo" };
const account = () => ({ token: "synthetic", generation: 1, userId: "person", tenantId: "tenant" });
const scope = (signal = new AbortController().signal) => ({
  userId: "person", tenantId: "tenant", generation: 1, role: "ADMIN" as const,
  itemId: "m_demo", companyId: "c_demo", companyName: "Demo", updatedAt: response.item.updatedAt,
  serverNowMs: 1799999700000, requestStarted: performance.now(), signal,
});

it("ships disabled and keeps an immutable, literal display snapshot without the MAC", () => {
  expect(MEMORY_CONSENT_PREVIEW).toBe(false);
  const text = "  <b>literal</b>\r\n 🎉  ";
  const item = { ...response.item, content: text };
  const review = memoryReview({ ...response, item }, { ...scope(), role: "OWNER" })!;
  item.content = "altered";
  expect(review.read(account(), company)?.candidate).toEqual({ companyId: "c_demo", companyName: "Demo", content: text });
  expect(JSON.stringify(review)).not.toContain(response.review);
  review.cancel();
  expect(review.read(account(), company)).toBeNull();
});

it.each([
  { version: "memory-consent.v2" }, { review: "b" }, { review: "G".repeat(64) },
  { expiresAtMs: 1799999700000 }, { expiresAtMs: response.expiresAtMs + 1 },
  { expiresAtMs: Infinity }, { cancelled: true }, { item: null }, { status: "APPROVED" },
])("refuses expired, malformed or unexpected envelopes %#", change => {
  expect(memoryReview({ ...response, ...change }, scope())).toBeNull();
});

it.each([
  { content: "" }, { content: undefined }, { content: "\u202Etrick" }, { content: "\ud800" },
  { id: "other" }, { companyId: "other" }, { type: "UNKNOWN" }, { confidence: true },
  { confidence: -1 }, { confidence: NaN }, { confidence: 1.1 }, { updatedAt: "2026-12-18T00:00:00.001Z" },
])("refuses substituted or incomplete item %#", change => {
  expect(memoryReview({ ...response, item: { ...response.item, ...change } }, scope())).toBeNull();
});

it("refuses stale scope, revoked access and elapsed request time", () => {
  const source = scope();
  expect(memoryReview(response, { ...source, role: "MEMBER" as "ADMIN" })).toBeNull();
  expect(memoryReview(response, { ...source, serverNowMs: NaN })).toBeNull();
  const review = memoryReview(response, source)!;
  for (const change of [{ generation: 2 }, { token: null }, { userId: "new" }, { tenantId: "other" }]) {
    expect(review.read({ ...account(), ...change }, company)).toBeNull();
  }
  expect(review.read(account(), { ...company, id: "other" })).toBeNull();
  expect(review.read(account(), { ...company, name: "other" })).toBeNull();
  vi.spyOn(performance, "now").mockReturnValue(source.requestStarted + 300000);
  expect(review.read(account(), company)).toBeNull();
});

// Execute actual JSX and handlers with deterministic native lifecycle boundaries.
const ui = vi.hoisted(() => ({
  owner: { token: "synthetic", generation: 1, userId: "person", tenantId: "tenant" },
  source: null as MemoryReview | null, states: [] as unknown[], index: 0,
  live: { current: null as MemoryReview | null }, effect: (() => undefined) as () => undefined | (() => void),
  blur: () => {}, background: (_state: string) => {},
}));
vi.mock("react", () => ({
  createContext: () => ({}), useContext: () => ui.source, useRef: () => ui.live,
  useLayoutEffect: (fn: typeof ui.effect) => { ui.effect = fn; },
  useState: () => {
    const i = ui.index++;
    return [ui.states[i], (next: unknown) => { ui.states[i] = next; }];
  },
}));
vi.mock("react-native", () => ({
  Text: "Text", View: "View", Pressable: "Pressable", AppState: { currentState: "active",
    addEventListener: (_: string, fn: typeof ui.background) => { ui.background = fn; return { remove() {} }; } },
}));
vi.mock("expo-router", () => ({ useNavigation: () => ({
  isFocused: () => true, addListener: (_: string, fn: typeof ui.blur) => { ui.blur = fn; return () => {}; },
}) }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("../components/EntryRoles", () => ({ EntryRoles: "EntryRoles" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => ui.owner, useAppStore: () => ui.owner.generation }));
afterEach(() => {
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
  ui.states = []; ui.live.current = null; ui.source = null; ui.owner = account();
});
function render() {
  ui.index = 0;
  const tree = MemoryConsent({ company });
  const children = tree?.props.children;
  return { tree, options: children?.[4].props.children.map((n: any) => n.props), cancel: children?.[5].props.onPress };
}
it.each(["empty", "other"])("requires a new choice on return through %s", via => {
  const first = memoryReview(response, scope());
  ui.source = first;
  const initial = render();
  const leave = ui.effect();
  initial.options[0].onPress();
  leave?.();
  ui.source = via === "empty" ? null : memoryReview(response, scope());
  render();
  ui.effect()?.();
  ui.source = first;
  render();
  const cleanup = ui.effect();
  expect(render().options.map((p: any) => p.accessibilityState.checked)).toEqual([false, false]);
  cleanup?.();
});

it.each(["cancel", "account", "background", "blur", "expiry", "abort", "replacement"])(
  "never sends and retires a local choice after %s", cause => {
    vi.useFakeTimers();
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    expect(render().tree).toBeNull();
    const controller = new AbortController();
    ui.source = memoryReview(response, scope(controller.signal));
    const initial = render();
    const cleanup = ui.effect();
    for (const value of ["Demo", "c_demo", "Synthetic note", "memory.localOnly"]) expect(JSON.stringify(initial.tree)).toContain(value);
    expect(JSON.stringify(initial.tree)).not.toContain(response.review);
    const checked = () => render().options.map((p: any) => p.accessibilityState.checked);
    expect(checked()).toEqual([false, false]);
    initial.options[0].onPress();
    expect(checked()).toEqual([true, false]);
    initial.options[1].onPress();
    expect(checked()).toEqual([false, true]);
    if (cause === "cancel") initial.cancel();
    if (cause === "account") ui.owner.generation++;
    if (cause === "background") ui.background("background");
    if (cause === "blur") ui.blur();
    if (cause === "expiry") vi.advanceTimersByTime(300000);
    if (cause === "abort") controller.abort();
    if (cause === "replacement") {
      cleanup?.();
      ui.source = memoryReview({ ...response, review: "b".repeat(64) }, scope());
      render();
      const stop = ui.effect();
      initial.options[0].onPress();
      initial.cancel();
      expect(checked()).toEqual([false, false]);
      stop?.();
    } else {
      initial.options[0].onPress();
      expect(render().tree).toBeNull();
      cleanup?.();
    }
    expect(send).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("requires a second press for the current selection and ignores stale or repeated confirmations", () => {
  vi.useFakeTimers();
  const confirm = vi.fn();
  ui.source = memoryReview(response, scope());
  const draw = () => {
    ui.index = 0;
    return MemoryConsent({ company, confirm })!.props.children;
  };
  const first = draw();
  const cleanup = ui.effect();
  expect(first[6]).toBeFalsy();
  first[4].props.children[0].props.onPress();
  const obsolete = draw()[6].props.onPress;
  first[4].props.children[1].props.onPress();
  obsolete();
  expect(confirm).not.toHaveBeenCalled();
  const press = draw()[6].props.onPress;
  press();
  press();
  expect(confirm.mock.calls).toEqual([["REJECT"]]);
  cleanup?.();
});
