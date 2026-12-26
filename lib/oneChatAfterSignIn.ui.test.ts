import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GUV-02: a sign-in after a session that the server ended. Real sign-in screens, store, api client and kept words; the
// screens stand in the router's own stack, moved by the router's own reducer. Synthetic server. The drawing of a phone,
// its Back gesture and the keyboard are not in here.
const ui = vi.hoisted(() => ({ replace: (_: string) => {}, ref: { current: null as any } }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "android", select: (o: any) => o.android }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  StyleSheet: { absoluteFill: {}, create: (s: unknown) => s }, Alert: { alert: () => {} }, Keyboard: { isVisible: () => false },
  AccessibilityInfo: { announceForAccessibility: () => {}, isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({
  Link: "Link", useNavigation: () => ({}), useRouter: () => ({ replace: (to: string) => ui.replace(to) }), useNavigationContainerRef: () => ui.ref,
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock("./useRevealAboveKeyboard", () => ({ useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }) }));
vi.mock("./useDisclosureLink", () => ({ useDisclosureLink: () => ({ openTerms: () => {}, openPrivacy: () => {} }) }));
for (const [path, name] of [["Icon", "Icon"], ["HelmetLogo", "HelmetLogo"], ["OAuthButtonRow", "OAuthButtonRow"], ["AiDisclosureLink", "AiDisclosureLink"], ["AccountDeletionNotice", "AccountDeletionNotice"], ["MeshBackground", "MeshBackground"]])
  vi.doMock(`../components/${path}`, () => ({ [name]: () => null }));

import { setLocale, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";
import { useKeptText } from "./useKeptText";
import { api } from "./api";

const LoginScreen = (await import("../app/(auth)/login")).default;
const RegisterScreen = (await import("../app/(auth)/register")).default;
const load = createRequire(import.meta.url);
const build = "../node_modules/expo-router/build";
const { StackRouter } = load(`${build}/react-navigation/routers/StackRouter.js`);
const { indexNavigationTree, reduceNavigationTree, resolveOrigin } = load(`${build}/global-state/reduceNavigationTree.js`);

const NAMES = ["index", "(auth)", "(tabs)", "chat/index", "settings/index", "runs/[id]"];
const PATHS: Record<string, string> = { "/chat": "chat/index" };
const options = (routeNames: string[]) => ({ routeNames, routeParamList: {}, routeGetIdList: {} });
const router = StackRouter({});
const reduce = (state: any, action: any) => router.getStateForAction(state, action, options(state.routeNames));
const registry = new Map([["root", { reduce }], ["stack", { reduce }], ["auth", { reduce }]]);

let tree: any;
/** The router moves the stack one drawing after the new session is on the screen, or in the same one. */
let late = false;
let typed: Map<string, (text: string) => void>;
let shown: Map<string, string>;
let screen: ReturnType<typeof mountScreen>;
const waiting: any[] = [];
const stack = () => tree.routes[0].state;
const names = () => stack().routes.map((route: any) => route.name);
const front = () => stack().routes[stack().index];
const act = (action: any) => {
  const index = indexNavigationTree(tree);
  const next = reduceNavigationTree(action, registry, { origin: resolveOrigin(index.rootNode, index.nodes, registry), tree: index });
  if (!next.handled) throw new Error(`Nobody handled ${action.type}`);
  tree = next.nextState;
};

/** One field for words, as a screen keeps it. */
function Field({ id, slot }: { id: string; slot: string }) {
  const [text, setText] = useState("");
  useKeptText(slot, text, setText);
  typed.set(id, setText); shown.set(id, text);
  return null;
}
/** The stack as the root layout draws it: new screens for a new session, the routes stay. */
function Screens() {
  const generation = useAppStore(state => state.sessionGeneration);
  return createElement("View", { key: generation }, stack().routes.map((route: any) => createElement("View", { key: `${generation}:${route.key}` },
    route.name === "chat/index" ? createElement(Field, { key: `${generation}:${route.key}`, id: route.key, slot: "chat" })
      : route.name === "runs/[id]" ? createElement(Field, { key: `${generation}:${route.key}`, id: route.key, slot: "steer:r1" })
      : route.name === "(auth)" ? createElement((route.state.routes.at(-1).name === "login" ? LoginScreen : RegisterScreen) as any, { key: `${generation}:${route.key}` }) : null)));
}

const open = (...routes: string[]) => {
  tree = { ...tree, routes: [{ ...tree.routes[0], state: { ...stack(), index: routes.length - 1, routes: routes.map((name, i) => ({ key: `${name}-${i}`, name })) } }] };
  screen.all();
};
const enter = (user: string) => useAppStore.getState().setAuth(randomUUID(), `tenant-${user}`, { id: user, email: `${user}@example.invalid`, name: user }, randomUUID());
const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });

/** The server ends the session; the guard of a screen puts the sign-in in the place of the screen in front. */
async function end(auth = "login") {
  await api.me(useAppStore.getState().token!).catch(() => {});
  const { routes, index } = stack();
  tree = { ...tree, routes: [{ ...tree.routes[0], state: { ...stack(), routes: routes.map((route: any, i: number) => i !== index ? route : {
    key: "auth-route", name: "(auth)", state: { key: "auth", type: "stack", stale: false, index: 0, routeKeySeq: 9, routeNames: ["login", "register"], routes: [{ key: auth, name: auth }] },
  }) } }] };
  screen.all();
}
async function signIn(user: string) {
  vi.mocked(fetch).mockImplementation(async () => answer({ token: randomUUID(), refreshToken: randomUUID(), tenant: { id: `tenant-${user}` }, user: { id: user, email: `${user}@example.invalid`, name: user } }) as any);
  screen.all().filter(n => n.type === "TextInput").forEach(input => { input.props.onChangeText(input.props.secureTextEntry ? `Aa1!${randomUUID()}` : "someone@example.invalid"); screen.all(); });
  const agree = screen.all().find(n => n.props.accessibilityRole === "checkbox");
  agree?.props.onPress(); screen.all();
  screen.all().filter(n => n.type === "Pressable" && [t("auth.signIn"), t("register.createWorkspace")].includes(n.props.accessibilityLabel)).at(-1)!.props.onPress();
  await screen.settle();
  waiting.splice(0).forEach(act);
  await screen.settle();
}

beforeEach(() => {
  setLocale("en", { persist: false });
  typed = new Map(); shown = new Map();
  tree = { key: "root", type: "stack", stale: false, index: 0, routeKeySeq: 9, routeNames: ["__root"], routes: [{ key: "r", name: "__root",
    state: { key: "stack", type: "stack", stale: false, index: 0, routeKeySeq: 9, routeNames: NAMES, routes: [{ key: "chat/index-0", name: "chat/index" }] } }] };
  ui.replace = to => act({ type: "REPLACE", target: "stack", payload: { name: PATHS[to] } });
  ui.ref.current = { getRootState: () => tree, dispatchSync: (action: any) => { if (late) waiting.push(action); else act(action); } };
  vi.stubGlobal("fetch", vi.fn(async () => answer({ error: "ended" }, 401)));
  useAppStore.getState().clearAuth();
  enter("A");
  screen = mountScreen(() => createElement(Screens));
});
afterEach(() => { screen.unmount(); vi.unstubAllGlobals(); });

describe.each([[false], [true]])("one sign-in, one chat (stack moved a drawing later: %s)", moved => {
  beforeEach(() => { late = moved; });
  it.each([
    ["Settings over the chat", ["chat/index", "settings/index"], 0],
    ["the chat in front", ["chat/index"], 0],
    ["Settings over a chat over Home", ["(tabs)", "chat/index", "settings/index"], 1],
    ["two chats, words in the upper one", ["chat/index", "settings/index", "chat/index", "settings/index"], 2],
  ])("%s: the words of the same account are in front, nothing behind", async (_name, routes, at) => {
    open(...routes);
    typed.get(`${routes[at]}-${at}`)!("half a question");
    screen.all();
    await end();
    await signIn("A");
    expect(useAppStore.getState().user?.id).toBe("A");
    expect(names()).toEqual(["chat/index"]);
    expect(shown.get(front().key)).toBe("half a question");
  });

  it("another account gets one empty chat", async () => {
    open("chat/index", "settings/index");
    typed.get("chat/index-0")!("half a question");
    screen.all();
    await end();
    await signIn("B");
    expect(names()).toEqual(["chat/index"]);
    expect(shown.get(front().key)).toBe("");
  });

  it("a new account made there gets one empty chat too", async () => {
    open("chat/index", "settings/index");
    typed.get("chat/index-0")!("half a question");
    screen.all();
    await end("register");
    await signIn("C");
    expect(useAppStore.getState().user?.id).toBe("C");
    expect(names()).toEqual(["chat/index"]);
    expect(shown.get(front().key)).toBe("");
  });

  it("a sign-in with no chat under it opens one", async () => {
    open("(tabs)", "settings/index");
    await end();
    await signIn("A");
    expect(names()).toEqual(["chat/index"]);
    expect(front().key).toBeTruthy();
  });
});

it("words on another screen under the sign-in wait until that screen is opened again", async () => {
  late = false;
  open("runs/[id]", "settings/index");
  typed.get("runs/[id]-0")!("go on");
  screen.all();
  await end();
  await signIn("A");
  expect(names()).toEqual(["chat/index"]);
  expect(shown.get(front().key)).toBe("");
  act({ type: "PUSH", target: "stack", payload: { name: "runs/[id]" } });
  screen.all();
  expect(shown.get(front().key)).toBe("go on");
});
