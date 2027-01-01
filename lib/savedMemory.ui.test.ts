import { afterEach, expect, it, vi } from "vitest";
import { SavedMemory } from "../components/SavedMemory";
import type { SavedSource } from "./savedMemory";

const ui = vi.hoisted(() => ({
  source: null as SavedSource | null,
  owner: { token: "synthetic", generation: 1, tenantId: "tenant", userId: "person" },
  panel: null as unknown, effect: (() => undefined) as () => undefined | (() => void),
  blur: () => {}, background: (_state: string) => {},
}));
vi.mock("react", () => ({
  createContext: () => ({}), useContext: () => ui.source,
  useLayoutEffect: (fn: typeof ui.effect) => { ui.effect = fn; },
  useState: () => [ui.panel, (next: unknown) => { ui.panel = next; }],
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
vi.mock("./i18n", () => ({ useT: () => (key: string) => key, useLocale: () => "tr" }));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => ui.owner, useAppStore: () => ui.owner.generation }));
afterEach(() => { ui.panel = null; ui.owner.userId = "person"; ui.source = null; });

const render = (companyId = "c_demo") => SavedMemory({ companyId });
const row = { id: "m_demo", type: "SEMANTIC", content: "Synthetic note", updatedAt: "2026-12-18T00:00:00.000Z" };
it.each(["404", "member", "account", "company", "background", "blur", "close"])(
  "executes list and detail controls, clearing sensitive content on %s", async cause => {
    expect(render()).toBeNull();
    const scope = new AbortController();
    const detail = vi.fn().mockResolvedValue({ ...row, content: "Full text" });
    if (cause === "404") detail.mockRejectedValueOnce({ status: 404 });
    const list = vi.fn().mockResolvedValue([row]);
    ui.source = { ...ui.owner, companyId: "c_demo", membership: "MEMBER", signal: scope.signal, list, detail };
    render();
    const cleanup = ui.effect();
    expect(list).not.toHaveBeenCalled();
    render()!.props.onPress();
    await Promise.resolve();
    const rows = render()!;
    expect(JSON.stringify(rows)).toContain(row.content);
    const open = rows.props.children[3][0].props.onPress;
    open();
    expect(JSON.stringify(render())).not.toContain(row.content);
    await Promise.resolve();
    const text = JSON.stringify(render());
    if (cause === "404") expect(text).toContain("common.error");
    else expect(text).toContain("Full text");
    if (cause === "member") scope.abort();
    if (cause === "account") ui.owner.userId = "other";
    if (cause === "background") ui.background("background");
    if (cause === "blur") ui.blur();
    if (cause === "close") render()!.props.children.at(-1).props.onPress();
    const next = JSON.stringify(render(cause === "company" ? "other" : "c_demo"));
    expect(next).not.toContain("Full text");
    expect(next).not.toContain(row.content);
    cleanup?.();
    open();
    expect(detail).toHaveBeenCalledTimes(1);
  },
);
