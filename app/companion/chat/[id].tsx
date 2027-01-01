import { useTheme } from "../../../lib/useTheme";
import { type ComponentRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useNavigation, useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Svg, Path, Rect } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../../lib/store";
import { useKeptText } from "../../../lib/useKeptText";
import { api, ApiError, type SessionEvent } from "../../../lib/api";
import {
  RELAY_RECEIPTS,
  RELAY_RECEIPT_EVENTS,
  killCommand,
  relaySignals,
  trackedCommand,
  typedAnew,
  mergeSessionEvents,
  nextPollAfter,
  sanitizeSessionEvents,
  shouldStopPolling,
  steerCommand,
  companionScopeKey,
  stopsOnTheWay,
} from "../../../lib/companion";
import { PANEL_INCLUDE, latestPanelSnapshot } from "../../../lib/companyPanel";
import {
  clearSessionHistory,
  getSent,
  hydrateSent,
  isSentHydrated,
  subscribeSent,
  updateSent,
} from "../../../lib/relayChatStorage";
import {
  MAX_CHAT_MESSAGE_CHARS,
  acceptedStops,
  buildDaemonChatView,
  canSendChat,
  canStopChat,
  chatCommandId,
  withoutSending,
  withoutUnsent,
  STOP_ANSWER_TIMEOUT_MS,
  daemonChatHost,
  isAwaitingStale,
  parseChatInput,
  lastStopAnswer,
  stopAnswerState,
  withReceipts,
  type ChatBubble,
  type LocalChatEntry,
} from "../../../lib/relayChat";
import type { RelaySignal } from "../../../lib/companion";
import { withOfflineFallback } from "../../../lib/offlineFallback";
import { useFocusPoll } from "../../../lib/useFocusPoll";
import { useT, errorMessage } from "../../../lib/i18n";
import { BackHeader } from "../../../components/BackHeader";
import { StatusDot } from "../../../components/StatusDot";
import { Skeleton } from "../../../components/Skeleton";
import { ReportOutputRow } from "../../../components/ReportOutput";
import { GrowingTextInput } from "../../../components/GrowingTextInput";
import { MicButton, SpeakButton } from "../../../components/VoiceControls";
import { SEALED_COMPANION, sealedSessions } from "../../../lib/sealedCompanion";
import { secureStorage } from "../../../lib/secureStorage";

/**
 * Daemon chat over the relay (plan 1.4): chat with the Braavo daemon on the
 * user's OWN computer, which answers with the user's own keys or local
 * models. The phone only sends `steer`/`kill` and polls relay events — the
 * reduction to bubbles lives in lib/relayChat.ts (unit-tested).
 *
 * Distinct from app/chat (cloud cascade), which is untouched. The raw event
 * feed for the same session stays one tap away (header → Activity).
 */

// Faster while a turn streams (the daemon batches output ~every 250 ms),
// relaxed while idle.
const POLL_LIVE_MS = 1000;
const POLL_IDLE_MS = 2500;
/** How long a Stop waits for a message still being sent, so that it does not overtake it. */
const SEND_BEFORE_STOP_MS = 10_000;
/** Show the remaining-characters counter once the draft gets close. */
const COUNTER_FROM = MAX_CHAT_MESSAGE_CHARS - 500;

// The relay does not echo user turns back, so what the phone sent is kept
// on the device per session (lib/relayChatStorage.ts: last 200, AsyncStorage,
// cleared when the session ends and on sign-out).

function IconSend({ color }: { color: string }) {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Path d="M12 19V6M6 11l6-6 6 6" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function IconStop({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
      <Rect x={5} y={5} width={14} height={14} rx={2} fill={color} />
    </Svg>
  );
}

function Bubble({
  bubble,
  sessionId,
  onRetry,
}: {
  bubble: ChatBubble;
  sessionId: string;
  onRetry: (text: string) => void;
}) {
  const { colors } = useTheme();
  const t = useT();

  if (bubble.kind === "user") {
    const retryable = bubble.failed && !bubble.unconfirmed;
    const warning = bubble.receipt ? t(`companion.receipt.${bubble.receipt}`)
      : bubble.unconfirmed ? t("companion.commandUnknown") : t("relayChat.notSent");
    const label =
      bubble.command === "new"
        ? t("relayChat.cmdNew")
        : bubble.command === "model"
          ? t("relayChat.cmdModel")
          : bubble.command === "company"
            ? t("relayPanel.title")
            : null;
    return (
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        <Pressable
          disabled={!retryable}
          onPress={retryable ? () => onRetry(bubble.text) : undefined}
          accessibilityRole={retryable ? "button" : undefined}
          accessibilityLabel={bubble.failed ? `${bubble.text}. ${warning}` : bubble.text}
          style={{
            maxWidth: "82%",
            backgroundColor: colors.selected,
            borderRadius: 20,
            paddingHorizontal: 15,
            paddingVertical: 11,
            opacity: bubble.failed ? 0.6 : 1,
          }}
        >
          {label ? (
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11, color: colors.textMuted, marginBottom: 2 }}>
              {label}
            </Text>
          ) : null}
          <Text selectable style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary }}>
            {bubble.text}
          </Text>
        </Pressable>
        {bubble.failed ? (
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11.5, color: colors.danger }}>
            {warning}
          </Text>
        ) : null}
      </View>
    );
  }

  const isError = bubble.state === "error";
  return (
    <View style={{ gap: 6 }}>
      {isError && bubble.partial ? (
        <Text selectable style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary, lineHeight: 22 }}>
          {bubble.partial}
        </Text>
      ) : null}
      {bubble.text ? (
        <Text
          selectable
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: isError ? 13.5 : 14.5,
            color: isError ? colors.warning : colors.textPrimary,
            lineHeight: isError ? 20 : 22,
          }}
        >
          {bubble.text}
        </Text>
      ) : null}
      {bubble.state === "streaming" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <StatusDot status="running" size={6} ping />
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11, color: colors.textFaint }}>
            {t("relayChat.thinking")}
          </Text>
        </View>
      ) : bubble.state === "stopped" ? (
        <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11, color: colors.textFaint }}>
          {t("relayChat.stopped")}
        </Text>
      ) : null}
      {/* Apple 1.2 / Play AI-GC: the same visible report affordance the
          cloud chat shows under every AI answer. */}
      {bubble.state !== "streaming" && !isError && bubble.text ? <SpeakButton text={bubble.text} /> : null}
      {bubble.state !== "streaming" && (bubble.text || bubble.partial) ? (
        <ReportOutputRow target={`relay-chat:${sessionId}:${bubble.seq}`} />
      ) : null}
    </View>
  );
}

export default function DaemonChatRoute() {
  const { id } = useLocalSearchParams();
  const generation = useAppStore(s => s.sessionGeneration);
  return <DaemonChatScreen key={JSON.stringify([generation, id])} />;
}

function DaemonChatScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; label?: string; status?: string; surface?: string; cwd?: string }>();
  const sessionId = params.id;
  const navigation = useNavigation();
  const [owner] = useState(getAuthSessionSnapshot);
  const token = useAppStore((s) => s.token);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const [events, setEvents] = useState<SessionEvent[]>([]);
  // The server's poll `ended` flag is the source of truth — starting from the
  // list's status would skip the first poll and never load the history.
  const [ended, setEnded] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [pollFailures, setPollFailures] = useState(0);
  const [local, setLocalState] = useState<LocalChatEntry[]>(() => (sessionId ? getSent(sessionId) : []));
  const [sentReady, setSentReady] = useState(() => (sessionId ? isSentHydrated(sessionId) : true));
  const [draft, setDraft] = useState("");
  const typed = useRef(draft); // what stands in the field now, for what comes back later
  typed.current = draft;
  useKeptText(`relay:${sessionId}`, draft, setDraft);
  // The unanswered bubble whose words came back into the field: sent from there they are that message again.
  const again = useRef<LocalChatEntry | null>(null);
  const type = (text: string) => {
    if (again.current && typedAnew(again.current.text, text)) again.current = null;
    typed.current = text;
    setDraft(text);
  };
  /** Words that are neither in the field nor in the thread. The title says which chat they were for. */
  const nameLost = (why: string, words: string) => Alert.alert(params.label || t("relayChat.title"), `${why} “${words}”`);
  const [notice, setNotice] = useState<string | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => stopsOnTheWay.watch(() => redraw(n => n + 1)), []);
  const stopKey = companionScopeKey(owner, sessionId);
  const stopBusy = stopsOnTheWay.has(stopKey);
  const [now, setNow] = useState(() => Date.now());
  const afterRef = useRef(0);
  const pollingRef = useRef(false);
  const mounted = useRef(false);
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const revision = useRef(0);
  const closed = useRef(false);
  const gone = useRef(false); // refused for this account: the thread left the screen
  const refused = useRef<string | null>(null); // the message the chat itself refused: only the thread still says its words
  const [denied, setDenied] = useState(false);
  const retire = useCallback(() => {
    revision.current++;
    setConfirmed(null);
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    const off = navigation.addListener("blur", retire);
    return () => { mounted.current = false; revision.current++; off(); };
  }, [navigation, retire]);
  const current = useCallback(() => mounted.current && navigation.isFocused() &&
    isAuthSessionCurrent(owner), [navigation, owner]);
  const canAct = () => current() && confirmed !== null && confirmed === revision.current;
  const sendingRef = useRef(false);
  const sending = useRef<Promise<void> | null>(null); // a Stop goes out behind the message it is meant for
  const answered = useRef(0);
  const stoppedAt = useRef(0);
  const stops = useRef(0); // a message sent before a Stop does not write over what is said about it
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  // Mirror the shared per-session thread (the Company screen adds to it too).
  useEffect(() => {
    if (!sessionId) return;
    const off = subscribeSent((id) => {
      if (id !== sessionId) return;
      setLocalState(getSent(sessionId));
      setSentReady(isSentHydrated(sessionId));
    });
    void hydrateSent(sessionId);
    return off;
  }, [sessionId]);

  const setLocal = useCallback(
    (update: (prev: LocalChatEntry[]) => LocalChatEntry[]) => {
      if (sessionId) updateSent(sessionId, update);
    },
    [sessionId],
  );

  const view = useMemo(() => buildDaemonChatView(events, local, { ended }), [events, local, ended]);

  // An answer can be read before the server's own reply to the send: keep the last ones.
  const receipts = useRef<RelaySignal[]>([]);
  const answerStop = useCallback(() => {
    const pressed = acceptedStops.get(stopKey);
    const answer = pressed?.commandId && receipts.current.find(s => s.type === "command-receipt" && s.commandId === pressed.commandId);
    if (pressed && answer && answer.type === "command-receipt" && pressed.receipt !== answer.outcome) {
      acceptedStops.set(stopKey, { ...pressed, receipt: answer.outcome });
      redraw(n => n + 1);
    }
  }, [stopKey]);

  const poll = useCallback(async (signal?: AbortSignal) => {
    if (!token || !sessionId || denied || ended || pollingRef.current || !current() || signal?.aborted) return;
    const start = revision.current;
    const valid = () => current() && start === revision.current && !signal?.aborted;
    pollingRef.current = true;
    try {
      // Nothing is shown or sent here before this: controls wait for the first good poll.
      if (SEALED_COMPANION && await sealedSessions(secureStorage, { tenantId: owner.tenantId!, userId: owner.userId! }).has(sessionId)) {
        if (valid()) router.replace(`/companion/${sessionId}` as never);
        return;
      }
      if (!valid()) return;
      const result = await api.pollRelayEvents(token, sessionId, afterRef.current, { include: RELAY_RECEIPTS ? [...PANEL_INCLUDE, ...RELAY_RECEIPT_EVENTS] : PANEL_INCLUDE, signal });
      if (!valid()) return;
      if (!Array.isArray(result.events) || !Number.isSafeInteger(result.lastSeq) ||
          result.lastSeq < afterRef.current || typeof result.ended !== "boolean") throw new Error();
      const known = sanitizeSessionEvents(result.events);
      if (known.some(e => e.sessionId !== sessionId)) throw new Error();
      afterRef.current = nextPollAfter(afterRef.current, result);
      if (known.length > 0) setEvents((prev) => mergeSessionEvents(prev, known));
      answered.current = Math.max(answered.current, lastStopAnswer(known));
      const signals = RELAY_RECEIPTS ? relaySignals(result.events) : [];
      if (signals.length) {
        receipts.current = [...receipts.current, ...signals].slice(-200);
        setLocal(prev => withReceipts(prev, receipts.current));
        // It arrived after all: its words must not stand there to be sent once more.
        const held = again.current && getSent(sessionId).find(e => e.id === again.current!.id);
        if (held?.receipt === "written") {
          again.current = null;
          if (typed.current.trim() === held.text) {
            typed.current = "";
            setDraft("");
          }
        }
        answerStop();
      }
      if (signals.length || known.some(e => e.type === "agent-turn")) setNotice(n => n === t("companion.receipt.duplicate") ? null : n); // it answers now
      const pressed = acceptedStops.get(stopKey);
      if (pressed && answered.current > pressed.seq && (!pressed.receipt || pressed.receipt === "signalled")) acceptedStops.delete(stopKey);
      // A delayed command must not be replayed against another turn.
      if (known.some(e => e.type === "status" || e.type === "agent-turn" ||
          (e.type === "output" && !view.running))) revision.current++;
      const status = known.slice().reverse().find(e => e.type === "status");
      if (shouldStopPolling(result)) {
        closed.current = true;
        retire();
        setEnded(true);
      } else if (status?.state === "ended" || closed.current) {
        // Keep reading until the server marks the final page, without reopening controls.
        closed.current = true;
        retire();
      } else {
        setConfirmed(revision.current);
      }
      setLoadedOnce(true);
      setPollFailures(0);
    } catch (error) {
      if (!valid()) return;
      retire();
      setPollFailures((n) => n + 1);
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        closed.current = true;
        gone.current = true;
        setDenied(true);
        const lost = getSent(sessionId).find(e => e.id === refused.current && !e.receipt)?.text;
        if (lost && lost !== typed.current.trim()) nameLost(t("common.linkFailed"), lost);
        refused.current = null;
        if (typed.current.trim()) nameLost(t("common.linkFailed"), typed.current.trim());
        typed.current = "";
        setDraft("");
        setEvents([]);
        setLocalState([]);
        setLoadedOnce(false);
      }
    } finally {
      pollingRef.current = false;
    }
  }, [token, sessionId, stopKey, current, retire, denied, ended, view.running, setLocal, answerStop]);

  const snapshot = useMemo(() => latestPanelSnapshot(events), [events]);
  const ready = loadedOnce && sentReady;

  // The session ended: its thread is no longer kept on the device. What is
  // on screen stays visible until the user leaves (memory only).
  useEffect(() => {
    if (ended && sessionId) void clearSessionHistory(sessionId);
  }, [ended, sessionId]);

  const live = view.running || view.awaitingReply;
  const { refresh } = useFocusPoll(poll, {
    intervalMs: live ? POLL_LIVE_MS : POLL_IDLE_MS,
    enabled: Boolean(sessionId) && !ended && !denied,
  });

  const stopAnswer = stopAnswerState(acceptedStops.get(stopKey), events, now);
  const ticking = view.awaitingReply || stopAnswer === "waiting" || stopAnswer === "signalled";
  // Clock for the "your computer may be offline" hint while awaiting, and for a Stop without an answer.
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [ticking]);

  const lastBubble = view.bubbles[view.bubbles.length - 1];
  const scrollKey = `${view.bubbles.length}:${lastBubble && lastBubble.kind === "assistant" ? lastBubble.text.length : 0}`;
  useEffect(() => {
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, [scrollKey]);

  const stale = isAwaitingStale(view, now);
  const sendAllowed = canSendChat(view, ended, now);
  const stopAllowed = canStopChat(view, ended);
  const trimmedLength = draft.trim().length;
  const tooLong = trimmedLength > MAX_CHAT_MESSAGE_CHARS;

  // The company panel can append a turn before the relay echoes any events.
  const sameTurn = () => getSent(sessionId).at(-1)?.id === local.at(-1)?.id;
  const send = async () => {
    if (!token || !sessionId || sendingRef.current || !ready || !canAct() || !sameTurn()) return;
    if (stopsOnTheWay.has(stopKey)) return; // the draft stays
    const parsed = parseChatInput(draft);
    if (parsed.kind === "empty") return;
    if (parsed.kind === "too-long") {
      setNotice(t("relayChat.tooLong", { length: parsed.length, max: parsed.max }));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    if (parsed.kind === "model-usage") {
      setNotice(t("relayChat.modelUsage"));
      return;
    }
    if (!canSendChat(view, ended, Date.now())) return;
    // Apple 5.1.2(i): a chat turn sends user text to an AI model — same
    // consent gate as the cloud chat and the companion steer.
    // The draft stays and the notice says why, so dismissing the sheet never
    // looks like a message that silently went nowhere.
    if (aiConsentAt === null) {
      setNotice(t("relayChat.needsConsent"));
      setConsentSheetVisible(true);
      return;
    }

    if (useAppStore.getState().aiConsentAt === null) return;
    sendingRef.current = true;
    let sent!: () => void;
    sending.current = new Promise<void>(resolve => { sent = resolve; });
    const before = stops.current;
    const at = Date.now();
    const ids = RELAY_RECEIPTS ? chatCommandId(parsed.wire, getSent(sessionId), Math.max(stoppedAt.current, acceptedStops.get(stopKey)?.at ?? 0), again.current?.id) : null;
    again.current = null;
    const replaced = ids?.replaces ? getSent(sessionId).find(e => e.id === ids.replaces) : undefined;
    const entry: LocalChatEntry = {
      id: `u${at}`,
      text: parsed.wire,
      kind: parsed.kind,
      afterSeq: Math.max(afterRef.current, view.lastSeq),
      at,
      ...(ids ? { commandId: ids.commandId, sending: true } : {}),
    };
    const canSend = () => canAct() && useAppStore.getState().aiConsentAt !== null &&
      getSent(sessionId).at(-1)?.id === entry.id && !stopsOnTheWay.has(stopKey);
    setLocal((prev) => [...(ids?.replaces ? prev.filter(e => e.id !== ids.replaces) : prev), entry]);
    typed.current = "";
    refused.current = null;
    setDraft("");
    setNotice(null);
    // With receipts the words of a message that may have arrived come back into an empty field, still that same message.
    const giveBack = (of: LocalChatEntry | null) => {
      if (typed.current || !isAuthSessionCurrent(owner) || !mounted.current || closed.current) return false;
      again.current = of;
      typed.current = parsed.wire;
      setDraft(parsed.wire);
      return true;
    };
    const unanswered = () => { if (ids && before === stops.current) giveBack(entry); };
    // Neither the field nor the thread can say it any more.
    const goneToo = (why: string) => { if (gone.current && mounted.current) nameLost(why, parsed.wire); };
    Haptics.selectionAsync();
    try {
      const outcome = await withOfflineFallback((opts) => {
        if (!canSend()) throw new Error();
        return api.sendRelayCommand(token, sessionId, ids ? { ...steerCommand(parsed.wire), commandId: ids.commandId } : steerCommand(parsed.wire), { ...opts, canReplayAfterRefresh: canSend });
      });
      if (!isAuthSessionCurrent(owner)) return;
      if (!outcome.ran) {
        setLocal((prev) => withoutUnsent(prev, entry.id, replaced));
        if (getSent(sessionId).some(e => e.id === entry.id)) return; // the first sending was answered meanwhile
        if (!giveBack(replaced ?? null) && !replaced) nameLost(t("relayChat.sendFailed"), parsed.wire);
        return;
      }
      if (outcome.result?.success !== true) {
        setLocal((prev) => prev.map((x) => (x.id === entry.id && !x.receipt ? { ...x, failed: true, unconfirmed: true } : x)));
        if (!getSent(sessionId).some(x => x.id === entry.id && x.receipt)) { unanswered(); goneToo(t("companion.commandUnknown")); }
        if (canAct() && before === stops.current) setNotice(t("companion.commandUnknown"));
        return;
      }
      // What was said about an earlier Stop is over. One that nobody answered yet is still told.
      const pressed = acceptedStops.get(stopKey);
      if (ids && before === stops.current && pressed && (pressed.receipt || Date.now() - pressed.at >= STOP_ANSWER_TIMEOUT_MS)) acceptedStops.delete(stopKey);
      if (outcome.result.duplicate && canAct() && before === stops.current && !getSent(sessionId).some(e => e.id === entry.id && e.receipt)) setNotice(t("companion.receipt.duplicate"));
      if (canAct()) void refresh();
    } catch (e) {
      if (!isAuthSessionCurrent(owner)) return;
      // May have arrived, now or with its first sending.
      // A full queue took nothing, so that sending is known not to have arrived.
      const full = e instanceof ApiError && e.code === "RELAY_QUEUE_FULL";
      const unconfirmed = replaced !== undefined || (!full && e instanceof ApiError && (e.status === 0 || e.status >= 500));
      // The computer already answered: that is the truth, not the lost server answer.
      if (getSent(sessionId).some(x => x.id === entry.id && x.receipt)) return;
      setLocal((prev) => prev.map((x) => (x.id === entry.id ? { ...x, failed: true, unconfirmed } : x)));
      if (unconfirmed) unanswered();
      // The next read may be refused too and take the thread away.
      else if (!gone.current && e instanceof ApiError && [401, 403, 404].includes(e.status)) refused.current = entry.id;
      const why = unconfirmed && !full ? t("companion.commandUnknown") : errorMessage(e, t("relayChat.sendFailed"));
      goneToo(why);
      if (!canAct() || before !== stops.current) return;
      setNotice(why);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      // An ended chat is no longer kept on the device: nothing is saved there again.
      if (ids && isAuthSessionCurrent(owner) && (!closed.current || gone.current)) setLocal(prev => withoutSending(prev, entry.id));
      sendingRef.current = false;
      sending.current = null;
      sent();
    }
  };

  const stop = async () => {
    let turn = confirmed;
    const canStop = () => current() && turn !== null && turn === revision.current && sameTurn();
    if (!token || !sessionId || stopsOnTheWay.has(stopKey) || !showStop || !canStop()) return;
    // Always said, also after leaving the chat.
    const stopLost = (message: string) => {
      if (current() && !closed.current) setNotice(message);
      else if (isAuthSessionCurrent(owner)) Alert.alert(t("common.error"), message);
    };
    stopsOnTheWay.add(stopKey);
    stops.current++;
    stoppedAt.current = Date.now();
    const seq = Math.max(afterRef.current, view.lastSeq);
    const command = RELAY_RECEIPTS ? trackedCommand(killCommand(), null, null) : killCommand();
    try {
      if (sending.current) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([sending.current, new Promise<void>(resolve => { timer = setTimeout(resolve, SEND_BEFORE_STOP_MS); })]);
        clearTimeout(timer);
        // What the computer said meanwhile belongs to that same message.
        if (!closed.current) turn = revision.current;
      }
      const outcome = await withOfflineFallback((opts) => {
        if (!canStop()) throw new Error();
        return api.sendRelayCommand(token, sessionId, command, { ...opts, canReplayAfterRefresh: canStop });
      });
      if (outcome.ran && outcome.result?.success !== true) {
        stopLost(t("companion.commandUnknown"));
        return;
      }
      if (outcome.ran && answered.current <= seq) {
        // No commandId in the answer: the relay has receipts off.
        const id = "commandId" in command && outcome.result?.commandId === command.commandId ? command.commandId : undefined;
        acceptedStops.set(stopKey, { seq, at: Date.now(), ...(id ? { commandId: id } : {}) });
        answerStop();
        if (current()) setNow(Date.now());
      }
      if (outcome.ran && canStop()) {
        setNotice(null);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        void refresh();
      }
    } catch (e) {
      if (!isAuthSessionCurrent(owner)) return;
      const failure = e instanceof ApiError ? e.status : null;
      // Without an answer it may have arrived; a 404 is also what an already ended session answers.
      const unknown = failure === 0 || failure === 404 || (failure ?? 0) >= 500;
      if (unknown || failure === 401 || !current() || closed.current) stopLost(t(unknown ? "companion.commandUnknown" : "companion.stopNotSent"));
      else setNotice(canStop() ? errorMessage(e, t("relayChat.stopFailed")) : t("relayChat.stopFailed"));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      stopsOnTheWay.delete(stopKey);
    }
  };

  const openActivity = () => {
    if (!sessionId || !current() || denied || closed.current && !ended) return;
    const q = new URLSearchParams();
    q.set("surface", params.surface ?? "cli");
    if (params.label) q.set("label", params.label);
    if (params.cwd) q.set("cwd", params.cwd);
    q.set("status", ended ? "ended" : view.running ? "running" : "idle");
    router.push(`/companion/${sessionId}?${q.toString()}` as never);
  };

  const openCompany = () => {
    if (!sessionId || !current() || denied || closed.current && !ended) return;
    const q = new URLSearchParams();
    if (params.label) q.set("label", params.label);
    q.set("from", "chat");
    router.push(`/companion/company/${sessionId}?${q.toString()}` as never);
  };

  const host = daemonChatHost(params.label);
  const statusLine = ended
    ? t("companion.status.ended")
    : pollFailures > 0
      ? t("relayChat.reconnecting")
      : view.running
        ? t("relayChat.thinking")
        : view.awaitingReply
          ? stale
            ? t("relayChat.waitingStale")
            : t("relayChat.waiting")
          : host ?? t("companion.status.idle");

  const showCounter = trimmedLength >= COUNTER_FROM;
  // Wait for the first poll so a new message is anchored after the real
  // latest seq (see LocalChatEntry.afterSeq).
  const sendDisabled = stopBusy || confirmed === null || !ready || !sendAllowed || trimmedLength === 0;
  // Also after a long silence: a /run waiting on a sleeping computer can still be stopped. Send is then offered beside it.
  const showStop = confirmed !== null && ready && stopAllowed;

  if (denied) return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader title={t("relayChat.title")} />
      <Text accessibilityRole="alert" style={{ color: colors.danger, padding: 18 }}>{t("common.linkFailed")}</Text>
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
    >
      <BackHeader
        title={
          <View>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
                fontSize: 18,
                color: colors.textPrimary,
                letterSpacing: 0,
              }}
            >
              {t("relayChat.title")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              {live && confirmed !== null && !ended ? <StatusDot status="running" size={6} ping /> : null}
              <Text
                numberOfLines={1}
                style={{
                  fontFamily: "Inter_400Regular",
                  fontSize: 10.5,
                  color: pollFailures > 0 || stale ? colors.warning : colors.textFaint,
                }}
              >
                {statusLine}
              </Text>
            </View>
          </View>
        }
        trailing={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            onPress={openCompany}
            accessibilityRole="button"
            accessibilityLabel={snapshot ? `${t("relayPanel.title")}: ${snapshot.company.name}` : t("relayPanel.title")}
            style={{
              paddingVertical: 7,
              paddingHorizontal: 11,
              borderRadius: 999,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.glassBorder,
            }}
          >
            <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12, color: colors.textPrimary }}>
              {t("relayPanel.title")}
            </Text>
          </Pressable>
          <Pressable
            onPress={openActivity}
            accessibilityRole="button"
            accessibilityLabel={t("relayChat.openActivity")}
            style={{
              paddingVertical: 7,
              paddingHorizontal: 11,
              borderRadius: 999,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.glassBorder,
            }}
          >
            <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12, color: colors.textSecondary }}>
              {t("relayChat.openActivity")}
            </Text>
          </Pressable>
          </View>
        }
      />

      <ScrollView
        cssInterop={false}
        ref={scrollRef}
        contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 18, gap: 18 }}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {!ready ? (
          <View style={{ gap: 12 }}>
            <Skeleton height={44} radius={14} />
            <Skeleton height={80} radius={14} />
          </View>
        ) : view.bubbles.length === 0 ? (
          <View style={{ gap: 12, paddingTop: 10 }}>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textMuted, lineHeight: 21 }}>
              {t("relayChat.intro")}
            </Text>
            <Text
              style={{
                fontFamily: "Inter_400Regular",
                fontSize: 13,
                color: colors.textFaint,
                lineHeight: 19,
                borderTopWidth: 1,
                borderTopColor: colors.glassBorder,
                paddingTop: 12,
              }}
            >
              {t("relayChat.commandsHint")}
            </Text>
          </View>
        ) : (
          view.bubbles.map((b) => (
            <Bubble
              key={b.id}
              bubble={b}
              sessionId={sessionId ?? ""}
              onRetry={(text) => {
                again.current = null;
                setDraft(text);
                setNotice(null);
              }}
            />
          ))
        )}

        {ready && !ended && stopAnswer !== "none" ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{ fontFamily: "Inter_400Regular", fontSize: 12, lineHeight: 17, color: stopAnswer === "unknown" || stopAnswer === "refused" ? colors.warning : colors.textFaint }}
          >
            {stopAnswer === "unknown" ? t("relayChat.stopUnknown")
              : stopAnswer === "waiting" ? t("companion.commandRequested")
                : t(`companion.receipt.${acceptedStops.get(stopKey)?.receipt ?? "signalled"}`)}
          </Text>
        ) : ready && confirmed !== null && view.awaitingReply ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {!stale ? <StatusDot status="running" size={6} ping /> : null}
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: stale ? colors.warning : colors.textFaint }}>
              {stale ? t("relayChat.waitingStale") : t("relayChat.waiting")}
            </Text>
          </View>
        ) : null}

        {ended ? (
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
            {t("relayChat.ended")}
          </Text>
        ) : null}
      </ScrollView>

      {!ended ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: Math.max(insets.bottom, 14), paddingTop: 4 }}>
          {notice || tooLong ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                fontFamily: "Inter_400Regular",
                fontSize: 12,
                color: colors.danger,
                marginBottom: 6,
                paddingHorizontal: 4,
                lineHeight: 17,
              }}
            >
              {notice ?? t("relayChat.tooLong", { length: trimmedLength, max: MAX_CHAT_MESSAGE_CHARS })}
            </Text>
          ) : null}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderWidth: 1,
              borderColor: tooLong ? colors.danger : colors.glassBorder,
              borderRadius: 18,
              paddingLeft: 18,
              paddingRight: 6,
              paddingVertical: 6,
              backgroundColor: colors.surface,
            }}
          >
            <GrowingTextInput
              value={draft}
              onChangeText={(v) => {
                type(v);
                if (notice) setNotice(null);
              }}
              placeholder={t("relayChat.placeholder")}
              accessibilityLabel={t("relayChat.placeholder")}
            />
            {showCounter ? (
              <Text
                style={{
                  fontFamily: "Inter_400Regular",
                  fontSize: 11,
                  color: tooLong ? colors.danger : colors.textFaint,
                }}
              >
                {t("relayChat.counter", { length: trimmedLength, max: MAX_CHAT_MESSAGE_CHARS })}
              </Text>
            ) : null}
            {!showStop ? (
              <MicButton
                draft={draft}
                onDraft={(v) => { type(v); if (notice) setNotice(null); }}
                onError={setNotice}
              />
            ) : null}
            {showStop ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("relayChat.stop")}
                accessibilityState={{ disabled: stopBusy }}
                onPress={() => void stop()}
                disabled={stopBusy}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.surfaceVariant,
                  borderWidth: 1,
                  borderColor: colors.danger + "4D",
                  opacity: stopBusy ? 0.5 : 1,
                }}
              >
                <IconStop color={colors.danger} />
              </Pressable>
            ) : null}
            {!showStop || stale ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("relayChat.send")}
                accessibilityState={{ disabled: sendDisabled }}
                onPress={() => void send()}
                disabled={sendDisabled}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: sendDisabled || tooLong ? colors.surfaceVariant : colors.buttonPrimary,
                }}
              >
                <IconSend color={sendDisabled || tooLong ? colors.textFaint : colors.onPrimary} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
