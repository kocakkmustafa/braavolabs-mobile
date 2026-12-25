import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { SUPPORTED_LOCALES } from "./localeRegistry";

const s = vi.hoisted(() => ({ on: true, os: "ios", present: true, consent: "yes" as string | null, token: "", fetch: vi.fn(),
  words: vi.fn(), take: vi.fn(), done: vi.fn(), category: vi.fn(), tell: vi.fn(), forget: vi.fn() }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => s.present ? { words: s.words, take: s.take, done: s.done } : null }));
vi.mock("expo-notifications", () => ({ setNotificationCategoryAsync: s.category, scheduleNotificationAsync: s.tell, clearLastNotificationResponseAsync: s.forget }));
vi.mock("react-native", () => ({ Platform: { get OS() { return s.os; } } }));
vi.mock("./watchDecision", () => ({ get WATCH_DECISIONS() { return s.on; } }));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => ({ token: s.token }), isAuthSessionCurrent: () => true,
  useAppStore: { getState: () => ({ aiConsentAt: s.consent }) } }));
vi.mock("./api", () => ({ apiFetch: s.fetch, OfflineBlockedError: class extends Error {},
  ApiError: class extends Error { constructor(readonly status: number) { super("Synthetic"); } } }));
import { ApiError, OfflineBlockedError } from "./api";
import { answerFromNotification, isSessionReply, prepareSessionReply, REPLY_ACTION } from "./sessionReply";
import { SESSION_REPLY_COPY } from "./sessionReplyCopy";

const copy = SESSION_REPLY_COPY.en;
const reply = (userText?: string, data: object = { v: 1, kind: "run", id: "r1", question: "q1" }) =>
  ({ actionIdentifier: REPLY_ACTION, userText, notification: { request: { identifier: "n1", content: { data } } } }) as never;
const said = () => s.tell.mock.calls.map(([n]) => n.content.body);
const error = (status: number) => new (ApiError as unknown as new (status: number) => Error)(status);

beforeEach(() => {
  Object.assign(s, { on: true, os: "ios", present: true, consent: "yes", token: randomUUID() });
  for (const f of [s.fetch, s.done, s.category, s.tell, s.forget]) f.mockReset().mockResolvedValue(undefined);
  s.words.mockReset();
  // As modules/session-reply does: one answer is handed out once.
  let held = true;
  s.take.mockReset().mockImplementation(async () => { const first = held; held = false; return first; });
});

it("sends the shown words once, to the question of the notification, and says so", async () => {
  await answerFromNotification(reply("  Use the blue one "), "en");
  await answerFromNotification(reply("Use the blue one"), "en");
  expect(s.fetch).toHaveBeenCalledOnce();
  const [path, options] = s.fetch.mock.calls[0];
  expect(path).toBe("/approvals/q1/decide");
  expect(options).toMatchObject({ method: "POST", token: s.token });
  expect(JSON.parse(options.body)).toEqual({ decision: "APPROVED", note: "Use the blue one", reply: true });
  expect(said()).toEqual([copy.sent]);
  expect(s.tell.mock.calls[0][0].content.data).toEqual({ v: 1, kind: "run", id: "r1" });
  expect(JSON.stringify(s.tell.mock.calls)).not.toContain("blue");
  expect(s.forget).toHaveBeenCalled();
  expect(s.done).toHaveBeenCalledExactlyOnceWith("n1");
});

it.each([
  ["answered or closed", () => error(409), "closed"],
  ["still open, the run is not ready", () => Object.assign(error(409), { code: "RUN_NOT_READY" }), "notSent"],
  ["still open behind a signed step", () => Object.assign(error(409), { code: "signed_step_running" }), "notSent"], ["another account", () => error(404), "notSent"], ["no permission", () => error(403), "notSent"],
  ["signed out", () => error(401), "notSent"], ["offline mode", () => new OfflineBlockedError("x"), "notSent"],
  ["no answer in time", () => new Error("Aborted"), "unknown"], ["server error", () => error(500), "unknown"], ["timeout", () => error(408), "unknown"],
] as const)("tells the truth and never sends twice: %s", async (_, cause, outcome) => {
  s.fetch.mockRejectedValue(cause());
  await answerFromNotification(reply("Yes"), "en");
  expect(s.fetch).toHaveBeenCalledOnce();
  expect(said()).toEqual([copy[outcome]]);
  expect(s.done).toHaveBeenCalledOnce();
});

it.each([
  ["no words", () => reply("  ")], ["no text at all", () => reply()], ["too many words", () => reply("x".repeat(4_001))],
  ["no question", () => reply("Yes", { v: 1, kind: "run", id: "r1" })], ["an odd id", () => reply("Yes", { kind: "run", question: "../x" })],
  ["an approval", () => reply("Yes", { kind: "approval", id: "a1", question: "a1" })],
  ["no consent", () => { s.consent = null; return reply("Yes"); }], ["signed out", () => { s.token = ""; return reply("Yes"); }],
])("sends nothing and says so: %s", async (_, make) => {
  await answerFromNotification(make(), "en");
  expect(s.fetch).not.toHaveBeenCalled();
  expect(said()).toEqual([copy.notSent]);
});

it.each([["too late", () => s.take.mockResolvedValue(false)], ["switch off", () => { s.on = false; }], ["Android", () => { s.os = "android"; }],
  ["older app", () => { s.present = false; }]])("sends nothing by itself: %s", async (_, change) => {
  change();
  await answerFromNotification(reply("Yes"), "en");
  expect(s.fetch).not.toHaveBeenCalled();
  expect(s.tell).not.toHaveBeenCalled();
});

it("gives the system a field for an unlocked device only, in the app's language, and only with the switch", async () => {
  await prepareSessionReply("ar");
  expect(s.words).toHaveBeenCalledExactlyOnceWith(SESSION_REPLY_COPY.ar.notSent);
  expect(s.category).toHaveBeenCalledExactlyOnceWith("braavo.question", [{ identifier: "braavo.reply", buttonTitle: SESSION_REPLY_COPY.ar.reply,
    textInput: { submitButtonTitle: SESSION_REPLY_COPY.ar.send, placeholder: SESSION_REPLY_COPY.ar.placeholder },
    options: { opensAppToForeground: false, isAuthenticationRequired: true } }]);
  s.on = false;
  await prepareSessionReply("en");
  expect(s.category).toHaveBeenCalledOnce();
  expect(isSessionReply({ actionIdentifier: "expo.modules.notifications.actions.DEFAULT" })).toBe(false);
});

it("has its own words in every language", () => {
  expect(Object.keys(SESSION_REPLY_COPY).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const [locale, words] of Object.entries(SESSION_REPLY_COPY)) {
    expect(Object.keys(words)).toEqual(Object.keys(copy));
    if (locale !== "en") for (const [key, value] of Object.entries(words)) expect(value.trim() && value, `${locale}:${key}`).not.toBe(copy[key as "sent"]);
  }
});
