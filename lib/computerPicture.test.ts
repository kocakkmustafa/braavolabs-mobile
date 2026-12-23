import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Approval } from "./inboxModel";
import type { ClickView } from "./computerClick";
import { ComputerPreview } from "../components/ComputerPreview";

// BIL-05: Approve waits for `onShown(true)`. Here the component runs with working state and effects:
// that word comes only after the system has drawn the picture, and is taken back when the picture goes.

type Slot = { value?: unknown; deps?: unknown[]; stop?: void | (() => void) };
const ui = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, dirty: false, due: [] as (() => void)[], load: null as unknown, left: 1, blur: () => {} }));
const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
vi.mock("react", () => {
  const slot = () => (ui.slots[ui.at++] ??= {}) as Slot;
  const effect = (fn: () => void | (() => void), deps: unknown[]) => {
    const s = slot();
    if (same(s.deps, deps)) return;
    s.deps = deps;
    ui.due.push(() => { s.stop?.(); s.stop = fn(); });
  };
  return {
    createContext: () => ({}), useContext: () => null, useEffect: effect, useLayoutEffect: effect,
    useState: (first: unknown) => {
      const s = slot();
      if (!("value" in s)) s.value = first;
      return [s.value, (v: unknown) => { if (!Object.is(s.value, v)) { s.value = v; ui.dirty = true; } }];
    },
  };
});
vi.mock("react-native", () => ({ View: "View", Text: "Text", Image: "Image", AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) } }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Circle: "Circle", Rect: "Rect" }));
const navigation = { isFocused: () => true, addListener: (_: string, fn: () => void) => { ui.blur = fn; return () => {}; } };
vi.mock("expo-router", () => ({ useNavigation: () => navigation }));
vi.mock("expo-crypto", () => ({ digest: vi.fn(), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => ({}), useAppStore: { subscribe: () => () => {} } }));
vi.mock("./api", () => ({ api: {} }));
vi.mock("./decisionQueueConfig", () => ({ APPROVAL_FRAMES: true }));
vi.mock("./approvalFrame", () => ({ loadApprovalFrame: () => (ui.load as () => Promise<unknown>)() }));
const click = { app: "synthetic.app", windowId: 4, windowTitle: "List", x: 1, y: 2, pointsWidth: 16, pointsHeight: 10, background: false, pngSha256: "a".repeat(64), actionHash: "v1:x" } as ClickView;
vi.mock("./computerPreview", () => ({ openComputerPreview: () => ({ ...click, uri: "data:synthetic", remaining: () => ui.left }) }));
vi.mock("../components/ApprovalPhone", () => ({ approvalPhone: { read: () => null }, useApprovalPhone: () => null }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (k: string) => k }));

const card = { id: "p16_x", status: "PENDING" } as Approval;
const source = () => ({ signal: new AbortController().signal, phone: { signal: new AbortController().signal } });
type Node = { type: unknown; props: Record<string, any> };
const nodes = (n: unknown): Node[] => (Array.isArray(n) ? n.flatMap(nodes) : n && typeof n === "object" ? [n as Node, ...nodes((n as Node).props.children)] : []);
const onShown = vi.fn();
function draw(props: object = { expects: click, onShown }) {
  let tree: unknown;
  do {
    [ui.at, ui.dirty] = [0, false];
    tree = ComputerPreview({ card, ...props });
    ui.due.splice(0).forEach(run => run());
  } while (ui.dirty);
  return nodes(tree).find(n => n.type === "Image");
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); onShown.mockReset(); Object.assign(ui, { slots: [], due: [], left: 60_000 }); });
afterEach(() => { for (const s of ui.slots as Slot[]) s.stop?.(); vi.useRealTimers(); });

it("says that the picture is shown only after it is drawn, and no longer when it cannot be drawn", async () => {
  ui.load = async () => source();
  expect(draw()).toBeUndefined();
  await wait(0);
  const image = draw()!;
  expect(image.props.source.uri).toBe("data:synthetic");
  expect(onShown).not.toHaveBeenCalledWith(true);
  image.props.onLoad();
  draw();
  expect(onShown).toHaveBeenLastCalledWith(true);
  draw()!.props.onError();
  draw();
  expect(onShown).toHaveBeenLastCalledWith(false);
});

it.each(["taken back", "expired", "left the screen"])("no longer shown: %s", async why => {
  ui.load = async () => source();
  draw();
  await wait(0);
  draw()!.props.onLoad();
  draw();
  expect(onShown).toHaveBeenLastCalledWith(true);
  if (why === "taken back") { ui.load = async () => null; await wait(8000); }
  if (why === "expired") { ui.left = 0; await wait(60_000); expect(ui.dirty).toBe(true); } // by itself, no touch needed
  if (why === "left the screen") ui.blur();
  expect(draw()).toBeUndefined();
  expect(onShown).toHaveBeenLastCalledWith(false);
});

it("a picture of anything else is not drawn", async () => {
  ui.load = async () => source();
  const other = { expects: { ...click, windowTitle: "Other" }, onShown };
  draw(other);
  await wait(0);
  expect(draw(other)).toBeUndefined();
  expect(onShown).not.toHaveBeenCalledWith(true);
});

it("asks often only on the screen of the click: the list of approvals shares the limit of the account", async () => {
  const load = vi.fn(async () => null);
  ui.load = load;
  draw();
  await wait(20_000);
  expect(load).toHaveBeenCalledTimes(9);
  for (const s of ui.slots as Slot[]) s.stop?.();
  Object.assign(ui, { slots: [], due: [] });
  load.mockClear();
  draw({});
  await wait(20_000);
  expect(load).toHaveBeenCalledTimes(3);
});
