import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// AJS-10: the real Telegram screen with the real password step, phone session, api client, store and translations.
// The server is synthetic and keeps the platform's contract of /telegram/v1. Not a device test.
const ui = vi.hoisted(() => ({ appState: new Set<(state: string) => void>(), push: vi.fn(), open: vi.fn(async (_url: string) => true), signing: true }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: (_: string, cb: (state: string) => void) => { ui.appState.add(cb); return { remove: () => ui.appState.delete(cb) }; } },
  AccessibilityInfo: { announceForAccessibility: () => {} }, NativeModules: {},
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: ui.push };
  return { useNavigation: () => navigation, useRouter: () => router, Redirect: "Redirect", useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./notifications", () => ({ pairingPush: undefined }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: ui.open }));
vi.mock("./approvalRecipient", async original => ({ ...await original<typeof import("./approvalRecipient")>(), phoneMatches: (phone: unknown) => ui.signing && !!phone }));
vi.mock("./approvalTarget", async original => ({ ...await original<typeof import("./approvalTarget")>(), APPROVAL_PUSH_DETAIL: true }));
vi.mock("./approvalPhone", async original => ({ ...await original<typeof import("./approvalPhone")>(), PHONE_APPROVAL_SESSIONS: true }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));

import TelegramScreen from "../app/settings/telegram";
import { approvalPhone } from "../components/ApprovalPhone";
import { chatAsk, matchesApprovalTap } from "./approvalTarget";
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { setHeldPhoneKey } from "./phoneProofCopy";
import { mountScreen } from "./screenMount";
import { getAuthSessionSnapshot, useAppStore } from "./store";
import { telegramCopy, TELEGRAM_COPY_FOR_TESTS, type TelegramCopyKey } from "./telegramCopy";

const c = (key: TelegramCopyKey) => telegramCopy(key);
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
/** A drawn line starts with a left-to-right mark; what is sent and hashed does not. */
const LRM = "\u200e", MESSAGE = `${LRM}Write the weekly summary`;
const planHash = "v1:" + "a".repeat(64);
const card = (over: object = {}) => ({
  title: "Weekly summary", goal: "Write the summary", sources: [], steps: [{ title: "Collect", needsApproval: false, risk: "low" }],
  estimate: { costUsd: { low: 0.02, high: 0.05 }, priced: true, durationSec: { low: 1, high: 2 }, isEstimate: true, basis: "x" },
  risk: "low", approvals: [], budget: {}, warnings: ["Note from the server"], ...over,
});
const inTenMinutes = () => new Date(Date.now() + 600_000).toISOString();
const job = (over: object = {}) => ({ updateId: "71", companyId: "co-1", message: "Write the weekly summary", issuedAt: new Date().toISOString(), confirmBefore: inTenMinutes(), ...over });

let handle: string, linked: boolean, jobs: any[], decisions: any[], plan: any;
let confirmAnswer: () => Promise<unknown>;
let linkAnswer: (() => unknown) | null;
let readAnswer: (() => unknown) | null, waitingAnswer: (() => unknown) | null;
let requests: { path: string; method: string; body: any; headers: Headers }[];
let screen: ReturnType<typeof mountScreen>;
const sent = (path: string) => requests.filter(r => r.path === path);
const front = (state: string) => ui.appState.forEach(cb => cb(state));

async function signIn() {
  screen.press(c("password"));
  screen.all().find(n => n.type === "TextInput")!.props.onChangeText(randomUUID());
  screen.press(c("password"));
  await screen.settle();
}

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  vi.stubEnv("EXPO_PUBLIC_TELEGRAM_CHANNEL", "1");
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  handle = randomBytes(32).toString("hex");
  linked = false; jobs = [job()]; decisions = []; plan = { intent: "job", card: card(), planHash };
  confirmAnswer = async () => { jobs = []; return reply({ status: "STARTED" }, 201); };
  linkAnswer = readAnswer = waitingAnswer = null;
  useAppStore.setState({ offlineMode: false });
  requests = []; ui.signing = true;
  ui.push.mockReset(); ui.open.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, ""), method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    requests.push({ path, method, body: init.body ? JSON.parse(init.body) : undefined, headers });
    if (path === "/auth/pairing-session") return reply({ handle }, 201);
    if (path === "/telegram/v1/link" && method === "GET") {
      return await readAnswer?.() ?? reply({ link: linked ? { linkedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-31T00:00:00Z" } : null, bot: "synthetic_bot" });
    }
    if (path === "/telegram/v1/link" && method === "DELETE") { linked = false; return reply({ ended: true }); }
    if (path === "/jobs/plan") return reply(plan);
    // Everything below needs the live phone session.
    if (headers.get("X-Braavo-Pairing-Handle") !== handle) return reply({ error: "Not found" }, 404);
    if (path === "/telegram/v1/link") {
      const code = randomBytes(32).toString("base64url");
      return linkAnswer?.() ?? reply({ code, expiresInSeconds: 300, url: `https://t.me/synthetic_bot?start=${code}` }, 201);
    }
    if (path === "/telegram/v1/pending") return await waitingAnswer?.() ?? reply({ jobs, decisions });
    if (path === "/telegram/v1/confirm") return confirmAnswer();
    return reply({ error: "unexpected" }, 500);
  }));
  screen = mountScreen(() => createElement(TelegramScreen));
  await screen.settle();
});
afterEach(() => { approvalPhone.end(); screen.unmount(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("switch", () => {
  it("OFF: the screen leaves at once and nothing is asked", async () => {
    screen.unmount();
    requests = [];
    vi.stubEnv("EXPO_PUBLIC_TELEGRAM_CHANNEL", "0");
    screen = mountScreen(() => createElement(TelegramScreen));
    await screen.settle();
    expect(screen.all().map(n => n.type)).toEqual(["Redirect"]);
    expect(requests).toEqual([]);
  });
});

describe("link", () => {
  it("needs the password for a code, shows it once, and drops it when the app leaves the front", async () => {
    expect(screen.texts()).toContain(c("notLinked"));
    expect(screen.button(c("getCode"))).toBeUndefined();
    expect(sent("/telegram/v1/pending")).toEqual([]);
    await signIn();
    screen.press(c("getCode"));
    await screen.settle();
    const line = screen.texts().find(text => text.startsWith("/start "))!;
    expect(line).toMatch(/^\/start [A-Za-z0-9_-]{43}$/);
    screen.press(c("open"));
    expect(ui.open).toHaveBeenCalledWith("https://t.me/synthetic_bot?start=" + line.slice(7));
    front("background");
    expect(screen.texts().join()).not.toContain(line.slice(7));
    linked = true;
    front("active");
    await screen.settle();
    expect(screen.texts().join()).toContain("January 31, 2026");
  });
  it("ends the link with the sign-in only", async () => {
    linked = true;
    screen.press(c("refresh"));
    await screen.settle();
    screen.press(c("unlink"));
    await screen.settle();
    expect(screen.texts()).toEqual(expect.arrayContaining([c("ended"), c("notLinked")]));
    expect(sent("/auth/pairing-session")).toEqual([]);
  });
  it.each([
    ["not one company", () => reply({ error: "one_company_required" }, 409), "err.company"],
    ["a refusal", () => reply({ error: "Not found" }, 404), "err.unavailable"],
    ["a link to another site", () => reply({ code: "a".repeat(43), expiresInSeconds: 300, url: "https://t.me.example.invalid/x?start=" + "a".repeat(43) }, 201), "err.failed"],
    ["a link with another code", () => reply({ code: "a".repeat(43), expiresInSeconds: 300, url: "https://t.me/synthetic_bot?start=" + "b".repeat(43) }, 201), "err.failed"],
  ] as const)("shows no code after %s", async (_name, answer, text) => {
    await signIn();
    linkAnswer = answer;
    screen.press(c("getCode"));
    await screen.settle();
    expect(screen.texts()).toContain(c(text));
    expect(screen.texts().some(line => line.startsWith("/start "))).toBe(false);
  });
});

describe("a request the server refused for want of a proof", () => {
  it.each([[null, "Not sent: this phone must be connected first."], ["own", "The server refused the change. Nothing was saved."]] as const)(
    "is named by what this phone holds (%s)", async (held, words) => {
      vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "1");
      setHeldPhoneKey(() => held);
      await signIn();
      readAnswer = () => reply({ error: "x", code: "CALLER_IDENTITY_REQUIRED" }, 403);
      screen.press(c("refresh"));
      await screen.settle();
      expect(screen.texts().join("\n")).toContain(words);
      setHeldPhoneKey(() => null);
    });
});

describe("when a part fails or comes late", () => {
  it("an ended link is shown as ended although nothing can be read after it", async () => {
    linked = true;
    await signIn();
    screen.press(c("refresh"));
    await screen.settle();
    readAnswer = waitingAnswer = () => reply({ error: "x" }, 500);
    screen.press(c("unlink"));
    await screen.settle();
    expect(screen.texts()).toEqual(expect.arrayContaining([c("ended"), c("notLinked")]));
    expect(screen.texts()).not.toContain(c("err.failed"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });
  it("a link that was read stays when the waiting list fails", async () => {
    linked = true;
    waitingAnswer = () => reply({ error: "x" }, 500);
    await signIn();
    expect(screen.texts()).toContain(c("err.failed"));
    expect(screen.button(c("unlink"))).toBeDefined();
  });
  it("a phone session that ended during the read is no refusal", async () => {
    await signIn();
    readAnswer = () => { approvalPhone.end(); return null; };
    screen.press(c("refresh"));
    await screen.settle();
    expect(screen.texts()).toContain(c("verify"));
    expect(screen.texts()).not.toContain(c("err.unavailable"));
  });
  it("a new phone session reads the waiting list also when the first read is slow", async () => {
    let free = () => {};
    readAnswer = () => new Promise(done => { free = () => done(null); });
    front("active");
    await screen.settle();
    await signIn();
    expect(sent("/telegram/v1/pending")).toEqual([]);
    readAnswer = null;
    free();
    await screen.settle();
    expect(screen.texts()).toContain(MESSAGE);
  });
  it.each([[true, "started"], [false, "err.unconfirmed"]] as const)("the answer to a yes is kept for a person who left the screen (started: %s)", async (ok, text) => {
    let answer = (_: unknown) => {};
    confirmAnswer = () => new Promise(done => { answer = done; });
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    screen.press(c("confirm"));
    await screen.settle();
    screen.unmount();
    if (ok) jobs = [];
    answer(ok ? reply({ status: "STARTED" }, 201) : reply({ error: "x" }, 500));
    screen = mountScreen(() => createElement(TelegramScreen));
    await screen.settle();
    expect(screen.texts()).toContain(c(text));
    expect(sent("/telegram/v1/confirm")).toHaveLength(1);
    screen.press(c("refresh"));
    await screen.settle();
    expect(screen.texts()).not.toContain(c(text));
  });
  it("another account sees nothing of the earlier one, also not a late answer", async () => {
    let answer = (_: unknown) => {};
    confirmAnswer = () => new Promise(done => { answer = done; });
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    screen.press(c("confirm"));
    await screen.settle();
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    answer(reply({ status: "STARTED" }, 201));
    await screen.settle();
    expect(screen.texts()).not.toContain(c("started"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });
  it("blocked AI requests: the link can be ended and the list read, a plan is refused with its reason", async () => {
    linked = true;
    useAppStore.setState({ offlineMode: true });
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    expect(screen.texts()).toContain(t("chat.errOfflineBlocked"));
    expect(sent("/jobs/plan")).toEqual([]);
    screen.press(c("unlink"));
    await screen.settle();
    expect(screen.texts()).toContain(c("ended"));
  });
});

describe("after the second review", () => {
  const plan1 = async () => {
    await signIn();
    screen.press(c("review"));
    await screen.settle();
  };
  it("an answer that was seen does not come back on the next visit", async () => {
    await plan1();
    screen.press(c("confirm"));
    await screen.settle();
    expect(screen.texts()).toContain(c("started"));
    screen.unmount();
    screen = mountScreen(() => createElement(TelegramScreen));
    await screen.settle();
    expect(screen.texts()).not.toContain(c("started"));
  });
  it("a plan stays open when the list is read again", async () => {
    await plan1();
    front("active");
    await screen.settle();
    expect(screen.button(c("confirm"))).toBeDefined();
    expect(sent("/jobs/plan")).toHaveLength(1);
  });
  it("a reading that works does not remove what another request said", async () => {
    await signIn();
    linkAnswer = () => reply({ error: "one_company_required" }, 409);
    screen.press(c("getCode"));
    front("active");
    await screen.settle();
    expect(screen.texts()).toContain(c("err.company"));
  });
  it("an access token that ran out asks for the password again and sends no second yes", async () => {
    await plan1();
    let renewed = false;
    const plain = globalThis.fetch as unknown as (url: string, init?: any) => Promise<unknown>;
    vi.stubGlobal("fetch", async (url: string, init: any = {}) => {
      if (String(url).endsWith("/auth/refresh")) {
        renewed = true;
        return reply({ token: "renewed-A", refreshToken: randomUUID() });
      }
      if (!renewed) {
        requests.push({ path: String(url).replace(/^.*\/api\/v1/, ""), method: init.method ?? "GET", body: undefined, headers: new Headers(init.headers) });
        return reply({ error: "Unauthorized" }, 401);
      }
      return plain(url, init);
    });
    useAppStore.setState({ refreshToken: randomUUID() });
    screen.press(c("confirm"));
    await screen.settle();
    await screen.settle();
    expect(screen.texts()).toContain(c("err.password"));
    expect(screen.texts()).toContain(c("verify"));
    expect(sent("/telegram/v1/confirm")).toHaveLength(1);
  });
});

describe("jobs", () => {
  it("starts only after the plan was shown and confirmed, bound to that message and plan", async () => {
    await signIn();
    expect(screen.texts()).toContain(MESSAGE);
    expect(screen.button(c("confirm"))).toBeUndefined();
    screen.press(c("review"));
    await screen.settle();
    expect(sent("/jobs/plan")[0].body).toEqual({ message: "Write the weekly summary", workspaceId: "co-1" });
    expect(screen.texts()).toEqual(expect.arrayContaining([`${LRM}Weekly summary`, `${LRM}1. Collect`, "Estimated cost: $0.02 – $0.05", `${LRM}Note from the server`]));
    expect(sent("/telegram/v1/confirm")).toEqual([]);
    screen.press(c("confirm"));
    await screen.settle();
    expect(sent("/telegram/v1/confirm").map(r => r.body)).toEqual([{ updateId: "71", companyId: "co-1", planHash, confirmed: true,
      messageDigest: createHash("sha256").update("Write the weekly summary").digest("hex") }]);
    expect(screen.texts()).toContain(c("started"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });
  it("brings the answer to a tap into view: it stands above the button", async () => {
    await signIn();
    const scrollTo = vi.fn();
    screen.all().find(n => n.type === "ScrollView")!.props.ref.current = { scrollTo };
    screen.press(c("review"));
    await screen.settle();
    expect(scrollTo).not.toHaveBeenCalled();
    screen.press(c("confirm"));
    await screen.settle();
    expect(screen.texts()).toContain(c("started"));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 0, animated: false });

    // A read nobody asked for fails: the person may be reading further down.
    waitingAnswer = async () => reply({ error: "x" }, 500);
    ui.appState.forEach(cb => cb("active"));
    await screen.settle();
    expect(screen.texts()).toContain(c("err.failed"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    screen.press(c("refresh"));
    await screen.settle();
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
  it("a cancelled plan sends nothing", async () => {
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    screen.press(t("common.cancel"));
    expect(screen.button(c("confirm"))).toBeUndefined();
    expect(sent("/telegram/v1/confirm")).toEqual([]);
  });
  it.each([
    ["409", async () => reply({ status: "START_UNCONFIRMED" }, 409), "err.unconfirmed"],
    ["500", async () => reply({ error: "x" }, 500), "err.unconfirmed"],
    ["a lost answer", async () => { throw new TypeError("Network request failed"); }, "err.unconfirmed"],
    ["an odd answer", async () => reply({ status: "MAYBE" }, 201), "err.unconfirmed"],
    ["a certain refusal", async () => reply({ status: "NOT_STARTED" }, 422), "err.notStarted"],
    ["an answer of the start that says nothing for certain", async () => reply({ status: "START_UNCONFIRMED" }, 409), "err.unconfirmed"],
    ["404", async () => reply({ error: "Not found" }, 404), "err.closed"],
    ["429", async () => reply({ error: "x" }, 429), "err.rate"],
  ] as const)("never says started after %s, and does not send again", async (_name, answer, text) => {
    confirmAnswer = answer;
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    screen.press(c("confirm"));
    await screen.settle();
    expect(screen.texts()).toContain(c(text));
    expect(screen.texts()).not.toContain(c("started"));
    expect(sent("/telegram/v1/confirm")).toHaveLength(1);
    expect(screen.button(c("confirm"))).toBeUndefined();
  });
  it("a start refused while the question is open: the card stays with its plan, says so, and the same yes starts one job", async () => {
    const start = confirmAnswer;
    confirmAnswer = async () => reply({ status: "NOT_STARTED", open: true }, 422);
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    screen.press(c("confirm"));
    await screen.settle();
    expect(screen.texts()).toEqual(expect.arrayContaining([c("err.kept"), MESSAGE]));
    expect(screen.texts()).not.toContain(c("err.notStarted"));
    expect(sent("/telegram/v1/confirm")).toHaveLength(1);
    // An older server stored the yes with this plan, so another plan could not start it any more.
    plan = { ...plan, planHash: "v1:" + "d".repeat(64) };
    confirmAnswer = start;
    screen.press(c("confirm"));
    await screen.settle();
    const [first, second] = sent("/telegram/v1/confirm");
    expect(second.body).toEqual(first.body);
    // It tells a newer server that this phone keeps the card.
    expect(first.headers.get("X-Braavo-Keeps-Question")).toBe("1");
    expect(requests.filter(r => r.path !== "/telegram/v1/confirm" && r.headers.has("X-Braavo-Keeps-Question"))).toEqual([]);
    expect(screen.texts()).toContain(c("started"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });
  it("shows an unknown price, approval steps and hidden characters as they are", async () => {
    jobs = [job({ message: "Pay ‮evil" })];
    plan = { intent: "job", planHash, card: card({ risk: "high", steps: [{ title: "Pay", needsApproval: true, risk: "high" }],
      estimate: { costUsd: { low: null, high: null }, priced: false } }) };
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    expect(screen.texts()).toEqual(expect.arrayContaining([`${LRM}Pay \u2066[U+202E]\u2069evil`, c("costUnknown"), c("risky"), `${LRM}1. Pay (needs approval)`]));
  });
  it("a line break in a step cannot draw a step of its own, and the button names the whole message", async () => {
    const message = `${"word ".repeat(30)}END`;
    jobs = [job({ message })];
    plan = { intent: "job", planHash, card: card({ steps: [{ title: "Pay\n2. Read", needsApproval: false, risk: "low" }] }) };
    await signIn();
    screen.press(`${c("review")}: ${message}`);
    await screen.settle();
    expect(screen.texts()).toContain(`${LRM}1. Pay⁦↵⁩2. Read`);
  });
  it.each([["chat", { intent: "chat" }, "notJob"], ["a broken plan", { intent: "job", card: {}, planHash }, "err.failed"]] as const)(
    "offers no yes for %s", async (_name, answer, text) => {
      plan = answer;
      await signIn();
      screen.press(c("review"));
      await screen.settle();
      expect(screen.texts()).toContain(c(text));
      expect(screen.button(c("confirm"))).toBeUndefined();
    });
  it("hides everything when the phone session ends", async () => {
    await signIn();
    screen.press(c("review"));
    await screen.settle();
    approvalPhone.end();
    await screen.settle();
    expect(screen.texts()).not.toContain(MESSAGE);
    expect(screen.button(c("confirm"))).toBeUndefined();
  });
});

describe("decisions", () => {
  const id = "p16_" + randomUUID();
  const ask = (over: object = {}) => ({ updateId: "72", approvalId: id, decision: "APPROVED", issuedAt: new Date().toISOString(), confirmBefore: inTenMinutes(), ...over });
  it("opens the signed review with the message it answers, and decides nothing itself", async () => {
    jobs = []; decisions = [ask()];
    await signIn();
    expect(screen.texts()).toContain(c("wantApprove"));
    screen.press(c("decide"));
    expect(ui.push).toHaveBeenCalledWith({ pathname: "/approval/[id]", params: { id, tap: expect.any(String) } });
    expect(chatAsk(id, getAuthSessionSnapshot(), "APPROVED")).toBe("72");
    expect(chatAsk(id, getAuthSessionSnapshot(), "REJECTED")).toBeNull();
    expect(requests.some(r => r.path.includes("decide"))).toBe(false);
  });
  it.each(["ended here", "ended in the chat", "replaced by a new one"])("a review that was opened from the chat is an ordinary one once the link is %s", async where => {
    linked = true; jobs = []; decisions = [ask()];
    await signIn();
    screen.press(c("decide"));
    const { tap } = ui.push.mock.calls[0][0].params;
    if (where === "ended here") screen.press(c("unlink"));
    else {
      if (where === "ended in the chat") linked = false;
      else readAnswer = () => reply({ link: { linkedAt: "2026-01-02T00:00:00Z", expiresAt: "2026-02-01T00:00:00Z" }, bot: "synthetic_bot" });
      screen.press(c("refresh"));
    }
    await screen.settle();
    expect(chatAsk(id, getAuthSessionSnapshot(), "APPROVED")).toBeNull();
    expect(matchesApprovalTap(id, getAuthSessionSnapshot(), tap)).toBe(true);
  });
  it("a request that still waits stays with its review after a refresh", async () => {
    linked = true; jobs = []; decisions = [ask()];
    await signIn();
    screen.press(c("decide"));
    screen.press(c("refresh"));
    await screen.settle();
    expect(chatAsk(id, getAuthSessionSnapshot(), "APPROVED")).toBe("72");
  });
  it("sends a phone that cannot sign to the approvals", async () => {
    ui.signing = false;
    jobs = []; decisions = [ask({ decision: "REJECTED" })];
    await signIn();
    expect(screen.texts()).toEqual(expect.arrayContaining([c("wantReject"), c("cannotSign")]));
    expect(screen.button(c("decide"))).toBeUndefined();
  });
});

describe("a job that waits until the person answers", () => {
  const DAYS = 3 * 86_400_000;
  let agent: string, shown: string | null, declineAnswer: () => unknown;
  const bodies = (path: string) => sent("/telegram/v1" + path).map(r => r.body);
  const press = async (key: TelegramCopyKey) => { screen.press(c(key)); await screen.settle(); await screen.settle(); };
  beforeEach(() => {
    agent = "Writer"; shown = "b".repeat(64);
    declineAnswer = () => { jobs = []; return reply({ status: "DECLINED" }); };
    jobs = [job({ issuedAt: new Date(Date.now() - DAYS).toISOString(), confirmBefore: new Date(Date.now() + DAYS).toISOString() })];
    waitingAnswer = () => reply({ jobs, decisions, waits: true, more: false });
    const base = globalThis.fetch as any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
      const answer = await base(url, init);
      if (String(url).endsWith("/telegram/v1/open")) return jobs.length ? reply({ ...jobs[0], company: "Bakery", agent, shown }) : reply({}, 404);
      if (String(url).endsWith("/telegram/v1/decline")) return declineAnswer();
      return answer;
    }));
  });

  it("shows who, what and the cost days later, and the yes carries exactly that", async () => {
    await signIn();
    expect(bodies("/pending")[0]).toEqual({ waits: true });
    expect(screen.texts()).toContain(c("stays"));
    await press("review");
    expect(bodies("/open")).toEqual([{ updateId: "71" }]);
    const texts = screen.texts().join("\n");
    for (const part of ["Bakery", "Writer", "Weekly summary", "$0.02 – $0.05"]) expect(texts).toContain(part);
    expect(bodies("/confirm")).toEqual([]);
    await press("confirm");
    expect(bodies("/confirm")).toEqual([{ updateId: "71", companyId: "co-1", planHash, confirmed: true, shown: "b".repeat(64),
      messageDigest: createHash("sha256").update("Write the weekly summary").digest("hex") }]);
    expect(screen.texts()).toContain(c("started"));
  });

  it.each([
    ["the agent", () => { agent = "Editor"; shown = "c".repeat(64); }, () => ["c".repeat(64), planHash]],
    ["the plan", () => { plan = { ...plan, planHash: "v1:" + "d".repeat(64) }; }, () => ["b".repeat(64), "v1:" + "d".repeat(64)]],
  ] as const)("changed since it was opened (%s): shown anew, and only another tap says yes to it", async (_name, change, expected) => {
    const start = confirmAnswer;
    confirmAnswer = async () => { change(); return reply({ status: "NOT_STARTED", open: true }, 422); };
    await signIn();
    await press("review");
    await press("confirm");
    expect(screen.texts()).toContain(c("err.changed"));
    expect(bodies("/confirm")).toHaveLength(1);
    expect(screen.texts().join("\n")).toContain(agent);
    confirmAnswer = start;
    await press("confirm");
    const last = bodies("/confirm")[1];
    expect([last.shown, last.planHash]).toEqual(expected());
    expect(screen.texts()).toContain(c("started"));
  });

  it("a refused start leaves the question here and says so; one that is gone does not", async () => {
    confirmAnswer = async () => reply({ status: "NOT_STARTED", open: true }, 422);
    await signIn();
    await press("review");
    await press("confirm");
    expect(screen.texts()).toEqual(expect.arrayContaining([c("err.kept"), MESSAGE]));
    expect(screen.button(c("confirm"))).toBeDefined();
    confirmAnswer = async () => { jobs = []; return reply({ status: "NOT_STARTED" }, 422); };
    await press("confirm");
    expect(screen.texts()).toContain(c("err.notStarted"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });

  it("a refused start whose question cannot be read again takes the old plan away", async () => {
    confirmAnswer = async () => { shown = "odd"; return reply({ status: "NOT_STARTED", open: true }, 422); };
    await signIn();
    await press("review");
    await press("confirm");
    expect(screen.texts()).toEqual(expect.arrayContaining([c("err.kept"), MESSAGE]));
    expect(screen.button(c("confirm"))).toBeUndefined();
  });

  it("a job that is gone when it is opened: said, and the list is read again without a tap", async () => {
    await signIn();
    const reads = bodies("/pending").length;
    jobs = [];
    await press("review");
    expect(screen.texts()).toContain(c("err.closed"));
    expect(bodies("/pending")).toHaveLength(reads + 1);
    expect(screen.texts()).not.toContain(MESSAGE);
    expect(screen.texts()).toContain(c("none"));
  });

  const no = async () => {
    const button = screen.all().find(n => n.props?.accessibilityLabel?.startsWith(c("decline") + ":") && n.props.onPress)!;
    button.props.onPress();
    await screen.settle(); await screen.settle();
  };
  it("a no ends it, also for somebody who can only refuse", async () => {
    shown = null;
    await signIn();
    await press("review");
    expect(screen.texts()).toContain(c("onlyNo"));
    expect(screen.button(c("confirm"))).toBeUndefined();
    expect(sent("/jobs/plan")).toEqual([]);
    await no();
    expect(bodies("/decline")).toEqual([{ updateId: "71" }]);
    expect(screen.texts()).toContain(c("declined"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });
  it("blocked AI requests: the question opens without its plan, and a no ends it", async () => {
    useAppStore.setState({ offlineMode: true });
    await signIn();
    await press("review");
    expect(screen.texts()).toContain(t("chat.errOfflineBlocked"));
    expect(screen.button(c("confirm"))).toBeUndefined();
    expect(sent("/jobs/plan")).toEqual([]);
    await no();
    expect(bodies("/decline")).toEqual([{ updateId: "71" }]);
    expect(screen.texts()).toContain(c("declined"));
  });
  it("a plan that cannot be read says so and can be read again", async () => {
    const good = plan;
    plan = { intent: "job" } as never;
    await signIn();
    await press("review");
    expect(screen.texts()).toEqual(expect.arrayContaining([c("err.failed"), MESSAGE]));
    expect(screen.texts()).not.toContain(c("notJob"));
    expect(screen.button(c("confirm"))).toBeUndefined();
    plan = good;
    await press("review");
    expect(screen.button(c("confirm"))).toBeDefined();
  });
  it("a refusal works while the plan cannot be read", async () => {
    plan = { intent: "job" } as never;
    await signIn();
    await press("review");
    await no();
    expect(screen.texts()).toContain(c("declined"));
    expect(screen.texts()).not.toContain(MESSAGE);
  });
  it.each([[409, "err.unconfirmed"], [404, "err.closed"], [500, "err.failed"]] as const)("a no answered with %s is not told as done", async (status, key) => {
    declineAnswer = () => reply({ status: "START_UNCONFIRMED" }, status);
    await signIn();
    await press("review");
    const reads = bodies("/pending").length;
    await no();
    expect(screen.texts()).toContain(c(key));
    expect(screen.texts()).not.toContain(c("declined"));
    expect(bodies("/pending").length).toBe(reads + 1);
  });
  it("says when older ones follow", async () => {
    waitingAnswer = () => reply({ jobs, decisions, waits: true, more: true });
    await signIn();
    expect(screen.texts()).toContain(c("more"));
  });
});

describe("copy", () => {
  it("every locale has every key and its placeholders", () => {
    const en = TELEGRAM_COPY_FOR_TESTS.en;
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).join();
    for (const locale of SUPPORTED_LOCALES) {
      const copy = TELEGRAM_COPY_FOR_TESTS[locale];
      expect(Object.keys(copy).sort()).toEqual(Object.keys(en).sort());
      for (const key of Object.keys(en) as TelegramCopyKey[]) {
        expect(copy[key].trim()).not.toBe("");
        expect(holes(copy[key])).toBe(holes(en[key]));
      }
    }
  });
});
