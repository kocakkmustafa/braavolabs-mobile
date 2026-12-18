import { beforeEach, expect, it, vi } from "vitest";
import { createTabDecisions } from "./tabDecisions";
import { bindApprovalTap } from "./approvalTarget";
import ApprovalRoute from "../app/approval/[id]";

const ui = vi.hoisted(() => ({
  tap: null as string | null,
  owner: { userId: "u", tenantId: "t", generation: 1, token: "synthetic" },
  decisions: null as unknown as ReturnType<typeof createTabDecisions>,
  read: vi.fn(), push: vi.fn(), state: [] as unknown[], index: 0,
  visible: { current: null }, focus: () => () => {}, change: (_: string) => {},
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn, useRef: () => ui.visible,
  useState(initial: unknown) {
    const i = ui.index++;
    if (!(i in ui.state)) ui.state[i] = typeof initial === "function" ? initial() : initial;
    return [ui.state[i], (value: unknown) => { ui.state[i] = value; }];
  },
}));
vi.mock("react-native", () => ({
  ScrollView: "ScrollView", Text: "Text", View: "View",
  AppState: { currentState: "active", addEventListener: (_: string, fn: typeof ui.change) => {
    ui.change = fn; return { remove() {} };
  } },
}));
vi.mock("expo-router", () => ({
  Redirect: "Redirect", useNavigation: () => ({}), useRouter: () => ({ push: ui.push }),
  useFocusEffect: (fn: typeof ui.focus) => { ui.focus = fn; }, useLocalSearchParams: () => ({ id: "a", tap: ui.tap }),
}));
vi.mock("./store", () => ({
  getTabDecisions: () => ui.decisions, getAuthSessionSnapshot: () => ({ ...ui.owner }),
  isAuthSessionCurrent: (o: typeof ui.owner) => o.generation === ui.owner.generation,
  useAppStore: (select: Function) => select({ ...ui.owner, sessionGeneration: ui.owner.generation, user: { id: ui.owner.userId } }),
}));
vi.mock("./approvalTarget", async importOriginal => ({
  ...await importOriginal<typeof import("./approvalTarget")>(), APPROVAL_PUSH_DETAIL: true, readApprovalTarget: ui.read,
}));
vi.mock("./api", () => ({ api: {} }));
vi.mock("./useDisclosureLink", () => ({ useDisclosureLink: () => ({ isCurrentVisit: () => true }) }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (k: string) => k }));
vi.mock("../app/(tabs)/approvals", () => ({ ApprovalCard: "ApprovalCard" }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("../components/BackHeader", () => ({ BackHeader: "BackHeader" }));

const row = { id: "a", runId: "r", status: "PENDING" };
beforeEach(() => {
  ui.state = [];
  ui.index = 0;
  ui.visible.current = null;
  ui.decisions = createTabDecisions();
  ui.read.mockReset().mockResolvedValue(row);
  ui.push.mockReset();
  ui.owner = { userId: "u", tenantId: "t", generation: 1, token: "synthetic" };
  ui.tap = bindApprovalTap("a", ui.owner);
});

function render() {
  ui.index = 0;
  const target = ApprovalRoute();
  if (target.type === "Redirect") return null;
  const tree = target.type(target.props);
  return tree.props.children[1].props.children[0];
}

it.each([{ userId: "other" }, { tenantId: "other" }, { generation: 2 }, { token: "" }])(
  "rejects a route mounted by a different owner %#", change => {
    Object.assign(ui.owner, change);
    expect(render()).toBeNull();
    expect(ui.read).not.toHaveBeenCalled();
  });

it.each(["blur", "background", "settled", "rotation", "other tap"])("invalidates a visible card on %s", async cause => {
  render();
  const leave = ui.focus();
  await Promise.resolve();
  const card = render();
  expect(card.props.approval).toEqual(row);
  expect(card.props.kind).toBe("open");
  card.props.onOpen();
  expect(ui.push).toHaveBeenCalledWith("/runs/r");
  if (cause === "blur") leave();
  if (cause === "background") ui.change("background");
  if (cause === "settled") ui.decisions.commit("a");
  if (cause === "rotation") ui.owner.token = "rotated";
  if (cause === "other tap") {
    bindApprovalTap("b", ui.owner);
    bindApprovalTap("a", ui.owner);
  }
  card.props.onOpen();
  expect(ui.push).toHaveBeenCalledTimes(1);
  expect(render()?.props.approval).toBeUndefined();
  leave();
});

it("hides a late pending read after server expiry and rechecks on return", async () => {
  render();
  const leave = ui.focus();
  ui.decisions.commit("a", true);
  await Promise.resolve();
  expect(render().props.approval).toBeUndefined();
  ui.change("background");
  ui.change("active");
  await Promise.resolve();
  expect(render().props.approval).toBeUndefined();
  ui.read.mockResolvedValue({ ...row, status: "EXPIRED" });
  ui.change("active");
  await Promise.resolve();
  expect(render().props.expiry).toEqual({ kind: "server-expired" });
  leave();
});
