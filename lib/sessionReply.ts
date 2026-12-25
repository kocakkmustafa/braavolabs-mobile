// EK4-05: a spoken or typed answer on the notification of a question that waits (docs/session-reply.md).
// The system shows the field, on the iPhone and on the Watch, and does the dictation; nothing is recorded here.
// One answer goes once, to the question the notification names, and its outcome comes back as a notification.
// It is no way to approve: the server takes `reply` for a question only.
// OFF: opens with EXPO_PUBLIC_WATCH_DECISIONS, and the server names a question only with its own switch.
import { requireOptionalNativeModule } from "expo";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { ApiError, apiFetch, OfflineBlockedError } from "./api";
import type { Locale } from "./i18n";
import { SESSION_REPLY_COPY } from "./sessionReplyCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";
import { WATCH_DECISIONS } from "./watchDecision";

export const REPLY_CATEGORY = "braavo.question";
export const REPLY_ACTION = "braavo.reply";
const SEND_MS = 12_000; // ReplyDesk.lastStart and this stay under the 22 seconds of the system part.
const MAX_CHARS = 4_000;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;

type Native = { words(notSent: string): void; take(id: string): Promise<boolean>; done(id: string): Promise<void> };
const native = () => requireOptionalNativeModule<Native>("SessionReply");
const on = () => WATCH_DECISIONS && Platform.OS === "ios" && process.env.EXPO_PUBLIC_MOCK !== "1";

export const isSessionReply = (response: { actionIdentifier: string }) => response.actionIdentifier === REPLY_ACTION;

/** Gives the system the reply field in the app's language. Asks for no permission. */
export async function prepareSessionReply(locale: Locale): Promise<void> {
  const host = on() ? native() : null;
  if (!host) return;
  const copy = SESSION_REPLY_COPY[locale] ?? SESSION_REPLY_COPY.en;
  host.words(copy.notSent);
  await Notifications.setNotificationCategoryAsync(REPLY_CATEGORY, [{
    identifier: REPLY_ACTION, buttonTitle: copy.reply,
    textInput: { submitButtonTitle: copy.send, placeholder: copy.placeholder },
    // Answered in place, and never from a locked device.
    options: { opensAppToForeground: false, isAuthenticationRequired: true },
  }]);
}

type Outcome = "sent" | "closed" | "notSent" | "unknown";

async function send(data: Record<string, unknown> | undefined, text: string | undefined): Promise<Outcome> {
  const owner = getAuthSessionSnapshot();
  const question = data?.question;
  const note = text?.trim();
  // The same consent as for an answer in the app: the words go to the model.
  if (data?.kind !== "run" || typeof question !== "string" || !ID.test(question) || !note || note.length > MAX_CHARS ||
      !owner.token || !useAppStore.getState().aiConsentAt) return "notSent";
  const over = new AbortController();
  const timer = setTimeout(() => over.abort(), SEND_MS);
  try {
    await apiFetch<unknown>(`/approvals/${question}/decide`, { method: "POST", token: owner.token, signal: over.signal,
      body: JSON.stringify({ decision: "APPROVED", note, reply: true }), canReplayAfterRefresh: () => isAuthSessionCurrent(owner) });
    return "sent";
  } catch (e) {
    if (e instanceof OfflineBlockedError) return "notSent";
    if (!(e instanceof ApiError)) return "unknown";
    // This refusal leaves the question open: a signed step still runs, nothing was taken over.
    if (e.status === 409) return e.code === "signed_step_running" ? "notSent" : "closed";
    return e.status >= 400 && e.status < 500 && e.status !== 408 ? "notSent" : "unknown";
  } finally { clearTimeout(timer); }
}

/** Sends one answer, once. What the system part does not hand out any more (too late, or sent before) is dropped. */
export async function answerFromNotification(response: Notifications.NotificationResponse, locale: Locale): Promise<void> {
  const { identifier, content } = response.notification.request;
  // The words stay in no last response of the app.
  void Notifications.clearLastNotificationResponseAsync().catch(() => {});
  const host = on() ? native() : null;
  if (!host || !await host.take(identifier).catch(() => false)) return;
  try {
    const data = content.data as Record<string, unknown> | undefined;
    const outcome = await send(data, response.userText);
    const id = data?.id;
    await Notifications.scheduleNotificationAsync({ identifier: `reply-${identifier}`, trigger: null, content: {
      title: "Braavolabs", body: (SESSION_REPLY_COPY[locale] ?? SESSION_REPLY_COPY.en)[outcome],
      data: { v: 1, kind: "run", ...(typeof id === "string" && ID.test(id) ? { id } : {}) } } });
  } catch { /* the run on the iPhone shows what counts */ } finally { await host.done(identifier).catch(() => {}); }
}
