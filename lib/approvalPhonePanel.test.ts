import { beforeEach, expect, it, vi } from "vitest";
import { ApprovalPhonePanel } from "../components/ApprovalPhonePanel";

const ui = vi.hoisted(() => ({
  generation: 1, start: vi.fn(), end: vi.fn(), session: null as object | null,
  stage: "idle", focus: () => () => {}, background: (_state: string) => {},
  refs: [{ current: "" }, { current: null }], index: 0,
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn, useRef: () => ui.refs[ui.index++],
  useState: () => [ui.stage, (stage: string) => { ui.stage = stage; }],
}));
vi.mock("react-native", () => ({
  Text: "Text", View: "View", AppState: { currentState: "active",
    addEventListener: (_: string, fn: typeof ui.background) => { ui.background = fn; return { remove() {} }; } },
}));
vi.mock("expo-router", () => ({
  useNavigation: () => ({ isFocused: () => true }), useFocusEffect: (fn: typeof ui.focus) => { ui.focus = fn; },
}));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => ({ generation: ui.generation }) }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (k: string) => k }));
vi.mock("../components/ApprovalPhone", () => ({
  useApprovalPhone: () => ui.session, approvalPhone: { pairingFailed: () => false, start: ui.start, end: ui.end, read: () => ui.session },
}));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("../components/Input", () => ({ Input: "Input" }));

function render() {
  ui.index = 0;
  const children = ApprovalPhonePanel({ generation: 1 }).props.children;
  return ui.session ? children : children.slice(1);
}

beforeEach(() => {
  ui.generation = 1;
  ui.session = null;
  ui.stage = "idle";
  ui.refs = [{ current: "" }, { current: null }];
  ui.start.mockReset().mockResolvedValue(true);
  ui.end.mockReset();
});

it.each(["submit", "blur", "background", "cancel", "account"])("submits only on a deliberate current press: %s", async action => {
  render()[1].props.onPress();
  const leave = ui.focus();
  const [input, submit, cancel] = render();
  expect(input.props.secureTextEntry).toBe(true);
  input.props.onChangeText("synthetic");
  expect(ui.start).not.toHaveBeenCalled();
  if (action === "account") ui.generation++;
  if (action === "blur") leave();
  if (action === "cancel") cancel.props.onPress();
  if (action === "background") ui.background("inactive");
  await Promise.all([submit.props.onPress(), submit.props.onPress()]);
  expect(ui.start).toHaveBeenCalledTimes(action === "submit" ? 1 : 0);
  leave();
  expect(ui.refs[0].current).toBe("");
});

it("aborts pending issuance on cancellation and never ends a replacement session", async () => {
  render()[1].props.onPress();
  render()[0].props.onChangeText("synthetic");
  const pending = render()[1].props.onPress();
  render()[2].props.onPress();
  expect(ui.start.mock.calls[0][1].aborted).toBe(true);
  await pending;
  expect(ui.stage).toBe("idle");
  ui.session = { enrolled: () => false };
  const end = render()[1].props.onPress;
  ui.session = { enrolled: () => false };
  end();
  expect(ui.end).not.toHaveBeenCalled();
  render()[1].props.onPress();
  expect(ui.end).toHaveBeenCalledTimes(1);
});
