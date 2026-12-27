import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GUV-02: the server ends a session. Real api client, real store, real hook, real sign-in frame; synthetic network.
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("react-native", () => ({
  View: "View", Text: "Text", StyleSheet: { absoluteFill: {} }, Platform: { OS: "ios" }, I18nManager: { allowRTL: () => {}, forceRTL: () => {} },
  AccessibilityInfo: { announceForAccessibility: () => {} }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({ usePathname: () => "/login" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({
  secureStorage: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }, removeItem: async (k: string) => { disk.delete(k); } },
}));
vi.mock("../components/SecondStep", () => ({ SecondStep: () => null }));

import { SignInFrame } from "../components/SignInFrame";
import { api } from "./api";
import { dismissClosedAccount, showClosedAccount, useClosedAccount } from "./closedAccount";
import { addField, useSessionEnded } from "./endedSession";
import { setLocale, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { getAuthSessionSnapshot, useAppStore } from "./store";
import { useKeptText } from "./useKeptText";

const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
/** A token that names a push session, so that ending the session sends its cleanup. */
const sessionToken = () => `h.${Buffer.from(JSON.stringify({ pushSessionId: randomUUID() })).toString("base64url")}.${randomUUID()}`;
const store = () => useAppStore.getState();
const thread = [{ id: "m1", role: "user", text: "asked by A" }] as any;
const enter = (user: string, tenant = `tenant-${user}`) => {
  const refresh = randomUUID();
  store().setAuth(sessionToken(), tenant, { id: user, email: `${user}@example.invalid`, name: user }, refresh);
  return refresh;
};

let requests: { path: string; body: string }[];
let refreshAnswer: () => unknown;
let stop: (() => void)[] = [];
const refreshes = () => requests.filter(r => r.path === "/auth/refresh");
/** Any request of the session, answered 401. */
const ask = () => api.me(store().token!).catch(error => error);

/** One field, mounted as the screens mount theirs. */
function field(slot: string) {
  let set!: (text: string) => void, shown = "";
  function Field() {
    const [text, setText] = useState("");
    set = setText; shown = text;
    useKeptText(slot, text, setText);
    return null;
  }
  const screen = mountScreen(() => createElement(Field));
  stop.push(() => screen.unmount());
  return { type: (text: string) => { set(text); screen.all(); }, read: () => { screen.all(); return shown; }, close: () => screen.unmount() };
}

beforeEach(async () => {
  setLocale("en", { persist: false });
  disk.clear(); requests = []; stop = [];
  refreshAnswer = () => answer({ error: "revoked" }, 401);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    requests.push({ path, body: String(init.body ?? "") });
    if (path === "/auth/refresh") return refreshAnswer();
    if (path === "/devices/push-session") return answer({ success: true });
    if (path === "/auth/login") return answer({ error: "no" }, 401);
    return answer({ error: "ended" }, 401);
  }));
  store().clearAuth();
  dismissClosedAccount();
});
afterEach(() => { stop.forEach(run => { try { run(); } catch { /* already closed */ } }); vi.unstubAllGlobals(); });

describe("a session that was ended elsewhere", () => {
  it("signs out once, says one sentence, and never sends the refused refresh token again", async () => {
    const refused = enter("A");
    await Promise.all([ask(), ask(), ask()]);
    await ask();
    await new Promise(done => setTimeout(done, 5));
    expect(refreshes()).toHaveLength(1);
    expect(requests.filter(r => r.body.includes(refused))).toEqual(refreshes());
    expect(requests.some(r => r.path === "/devices/push-session")).toBe(true);
    expect(store()).toMatchObject({ token: null, refreshToken: null, user: null, chatMessages: [] });
    const screen = mountScreen(() => createElement(SignInFrame, null, null));
    expect(screen.texts()).toEqual([t("auth.sessionEnded")]);
    await api.login("a@example.invalid", randomUUID()).catch(() => {});
    expect(screen.texts()).toEqual([]);
    screen.unmount();
  });

  it.each([["503", () => answer({}, 503)], ["429", () => answer({}, 429)], ["no network", () => { throw new TypeError("Network request failed"); }]])(
    "a renewal that fails for now (%s) signs nobody out and keeps every word", async (_name, reply) => {
      const refresh = enter("A");
      store().setChatMessages(thread);
      const draft = field("chat");
      draft.type("half a question");
      refreshAnswer = reply;
      await ask();
      expect(store()).toMatchObject({ refreshToken: refresh, chatMessages: thread });
      expect(store().token).not.toBeNull();
      expect(useSessionEnded.getState().ended).toBe(false);
      expect(draft.read()).toBe("half a question");
    });

  it("says nothing extra after a sign-out by hand or when the account is closed", async () => {
    enter("A");
    store().clearAuth();
    expect(useSessionEnded.getState().ended).toBe(false);
    enter("A");
    refreshAnswer = () => answer({ code: "ACCOUNT_CLOSED" }, 403);
    await ask();
    expect(store().token).toBeNull();
    expect(useSessionEnded.getState().ended).toBe(false);
    enter("A");
    showClosedAccount(null);
    refreshAnswer = () => answer({}, 401);
    await ask();
    expect(useClosedAccount.getState().open).toBe(true);
    expect(useSessionEnded.getState().ended).toBe(false);
  });
});

describe("what the person was typing", () => {
  /** A types, the session ends, the screens go. */
  async function lose() {
    enter("A");
    store().setChatMessages(thread);
    const chat = field("chat"), steer = field("steer:r1");
    chat.type("half a question"); steer.type("go on");
    await ask();
    chat.close(); steer.close();
    expect(store().token).toBeNull();
  }

  it("comes back once, in its own field, when the same account signs in again", async () => {
    await lose();
    expect(field("chat").read()).toBe("");
    expect(JSON.stringify([...disk])).not.toMatch(/half a question|asked by A/);
    enter("A");
    expect(store().chatMessages).toEqual(thread);
    expect(field("steer:r2").read()).toBe("");
    expect(field("chat").read()).toBe("half a question");
    expect(field("steer:r1").read()).toBe("go on");
    expect(field("chat").read()).toBe("");
  });

  it("does not write over words that are already in the field", async () => {
    await lose();
    enter("A");
    const screen = mountScreen(() => createElement(function Field() { useKeptText("chat", "new words", () => { throw new Error("overwritten"); }); return null; }));
    screen.unmount();
    expect(field("chat").read()).toBe("half a question");
  });

  it.each<[string, () => void]>([
    ["another account", () => { enter("B"); }],
    ["the same person in another workspace", () => { enter("A", "tenant-other"); }],
  ])("never reaches %s, nor the first one afterwards", async (_name, next) => {
    await lose();
    next();
    expect(store().chatMessages).toEqual([]);
    expect(field("chat").read()).toBe("");
    store().clearAuth();
    enter("A");
    expect(store().chatMessages).toEqual([]);
    expect(field("chat").read()).toBe("");
  });

  it("is dropped by a sign-out by hand", async () => {
    enter("A");
    store().setChatMessages(thread);
    const chat = field("chat");
    chat.type("half a question");
    store().clearAuth();
    chat.close();
    enter("A");
    expect(store().chatMessages).toEqual([]);
    expect(field("chat").read()).toBe("");
  });

  /** Signed in again, only the chat is opened, and the server ends that session too. */
  async function loseAgain(words = "") {
    await lose();
    enter("A");
    const chat = field("chat");
    expect(chat.read()).toBe("half a question");
    chat.type(words);
    await ask();
    chat.close();
    expect(store().token).toBeNull();
  }

  it("waits through a second ended session for a screen that was not opened again", async () => {
    await loseAgain("newer words");
    await (enter("A"), ask());
    enter("A");
    expect(field("chat").read()).toBe("newer words");
    expect(field("steer:r1").read()).toBe("go on");
    expect(field("steer:r1").read()).toBe("");
  });

  it("does not come back after it was given back and emptied, sent or removed there", async () => {
    await loseAgain();
    enter("A");
    expect(field("chat").read()).toBe("");
    expect(field("steer:r1").read()).toBe("go on");
  });

  it.each<[string, () => unknown]>([
    ["another account", () => { enter("B"); }],
    ["another account whose session is ended too", async () => { enter("B"); await ask(); }],
    ["the same person in another workspace", () => { enter("A", "tenant-other"); }],
    ["a sign-out by hand", () => { enter("A"); store().clearAuth(); }],
    ["a closed account", async () => { enter("A"); refreshAnswer = () => answer({ code: "ACCOUNT_CLOSED" }, 403); await ask(); }],
  ])("that waited is dropped by %s", async (_name, next) => {
    await loseAgain();
    await next();
    if (store().token) expect(field("steer:r1").read()).toBe("");
    enter("A");
    expect(field("steer:r1").read()).toBe("");
  });

  it("that waited does not follow the person into a workspace that a renewal moved them to", async () => {
    await loseAgain();
    enter("A");
    refreshAnswer = () => answer({ token: sessionToken(), refreshToken: randomUUID(), tenant: { id: "tenant-moved" }, user: { id: "A", email: "a@example.invalid", name: "A" } });
    await ask();
    expect(store()).toMatchObject({ tenantId: "tenant-moved", user: { id: "A" } });
    refreshAnswer = () => answer({ error: "revoked" }, 401);
    await ask();
    expect(store().token).toBeNull();
    enter("A", "tenant-moved");
    expect(field("steer:r1").read()).toBe("");
  });

  it("is taken only from fields of the session that ended", async () => {
    enter("A");
    stop.push(addField({ slot: "chat", text: "of an older session", generation: getAuthSessionSnapshot().generation - 1 }));
    await ask();
    enter("A");
    expect(field("chat").read()).toBe("");
  });
});

it("every field for a person's own words is kept, each under what it belongs to", () => {
  const slots: [string, string][] = [
    ["app/chat/index.tsx", '"chat"'], ["app/(tabs)/approvals.tsx", "`inbox-answer:${approval.id}`"],
    ["app/runs/[id].tsx", "`steer:${id}`"], ["app/runs/[id].tsx", "pendingInput ? `run-answer:${pendingInput.id}` : null"],
    ["app/companion/[id].tsx", "`companion:${sessionId}`"], ["app/companion/chat/[id].tsx", "`relay:${sessionId}`"],
    ["app/settings/automation/[id].tsx", "`automation:${JSON.stringify([wanted.type, wanted.platform, wanted.targetId])}`"],
    ["components/ExternalAutomationPanel.tsx", "`external:${view.approvalId}`"], ["components/ReportOutput.tsx", "`report:${target}`"],
    ["components/CompanyBuilder.tsx", 'open && !draft ? "company-builder" : null'], ["components/MemoryEdit.tsx", "`memory:${original}`"],
    ["components/ComputerTargetSection.tsx", "`computer-name:${computerId}`"],
    ["components/RunChat.tsx", "edited ? `run-chat:${id}:${edited.id}` : null"],
  ];
  for (const [file, slot] of slots) expect(readFileSync(file, "utf8"), file).toContain(`useKeptText(${slot}, `);
});
