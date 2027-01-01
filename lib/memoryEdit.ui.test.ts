import { expect, it, vi } from "vitest";
import { MemoryEdit } from "../components/MemoryEdit";
import type { EditView } from "./memoryEdit";

const ui = vi.hoisted(() => ({ value: "Original", latest: { current: "Original" } }));
vi.mock("react", () => ({ useRef: () => ui.latest, useState: () => [ui.value, (value: string) => { ui.value = value; }] }));
vi.mock("react-native", () => ({ Text: "Text", View: "View", TextInput: "TextInput" }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./useKeptText", () => ({ useKeptText: () => {} }));
vi.mock("./i18n", () => ({ useT: () => (key: string) => key }));

function render(editor: EditView) {
  const tree = MemoryEdit({ editor, original: "Original" });
  const rendered = typeof tree.type === "function" ? tree.type(tree.props) : tree;
  const nodes = (node: any): any[] => !node || typeof node !== "object" ? []
    : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props.children)];
  return nodes(rendered);
}
function buttons(editor: EditView) {
  return render(editor).filter(n => n.type === "Button").map(n => n.props);
}
it("does not offer unchanged text or silently truncate a proposal", () => {
  const propose = vi.fn();
  const draft: EditView = { stage: "draft", propose };
  expect(buttons(draft)[0].disabled).toBe(true);
  const input = render(draft).find(n => n.type === "TextInput").props;
  input.onChangeText("a".repeat(8001));
  expect(buttons(draft)[0].disabled).toBe(true);
  input.onChangeText("  New text  ");
  expect(buttons(draft)[0].disabled).toBe(false);
  buttons(draft)[0].onPress();
  expect(propose).toHaveBeenCalledWith("  New text  ");
});

it("separates withdrawal, review, explicit decision and cancellation", () => {
  const content = "New text";
  const preview = vi.fn(), withdraw = vi.fn(), choose = vi.fn(), confirm = vi.fn(), cancel = vi.fn();
  const pending = buttons({ stage: "pending", content, preview, withdraw });
  expect(pending.map(b => b.children)).toEqual(["memory.reviewEdit", "memory.withdraw"]);
  pending[1].onPress();
  expect(withdraw).toHaveBeenCalledOnce();
  expect(preview).not.toHaveBeenCalled();
  const review = buttons({ stage: "review", content, choose });
  expect(review.map(b => b.children)).toEqual(["memory.replace", "memory.rejectEdit"]);
  review[0].onPress();
  expect(choose).toHaveBeenCalledWith("APPROVE");
  const confirmation = buttons({ stage: "confirm", content, action: "APPROVE", confirm, cancel });
  expect(confirmation.map(b => b.children)).toEqual(["memory.replace", "common.cancel"]);
  confirmation[1].onPress();
  expect(cancel).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  expect(buttons({ stage: "busy" })).toEqual([]);
});

it("opens history separately and offers a proposal instead of immediate replacement", () => {
  const previous = vi.fn(), confirm = vi.fn(), cancel = vi.fn(), withdraw = vi.fn();
  ui.latest.current = ui.value = "Original";
  const draft: EditView = { stage: "draft", propose: vi.fn(), previous };
  const history = () => buttons(draft).find(b => b.children === "memory.previous");
  const edit = render(draft).find(n => n.type === "TextInput").props.onChangeText;
  const detached = history().onPress;
  edit("Unsaved text");
  detached();
  expect(history().disabled).toBe(true);
  expect(previous).not.toHaveBeenCalled();
  expect(render(draft).find(n => n.type === "TextInput").props.value).toBe("Unsaved text");
  edit("Original");
  expect(history().disabled).toBe(false);
  history().onPress();
  expect(previous).toHaveBeenCalledOnce();
  const state = { stage: "confirm", content: "Earlier text", action: "RESTORE", confirm, cancel } as const;
  expect(render(state).some(n => n.props.text === "Earlier text")).toBe(true);
  expect(buttons(state).map(b => b.children)).toEqual(["memory.restore", "common.cancel"]);
  buttons(state)[1].onPress();
  expect(confirm).not.toHaveBeenCalled();
  const recovered = buttons({ stage: "review", content: "Recovered text", choose: vi.fn(), withdraw });
  recovered.find(b => b.children === "memory.withdraw").onPress();
  expect(withdraw).toHaveBeenCalledOnce();
});

it("holds every decision that closes the entry, the withdrawal of a recovered review too", () => {
  const review: EditView = { stage: "review", content: "Recovered text", choose: vi.fn(), withdraw: vi.fn() };
  const tree = MemoryEdit({ editor: review, original: "Original", held: true });
  const nodes = (node: any): any[] => !node || typeof node !== "object" ? []
    : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props.children)];
  expect(nodes(tree).filter(n => n.type === "Button").map(n => [n.props.children, n.props.disabled])).toEqual([
    ["memory.withdraw", true], ["memory.replace", true], ["memory.rejectEdit", true],
  ]);
});
