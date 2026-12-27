import { announceCommand } from "../../lib/announceCommand";
import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Redirect, useNavigation, useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useKeptText } from "../../lib/useKeptText";
import { api, ApiError, OfflineBlockedError, type RelaySession, type SessionEvent } from "../../lib/api";
import {
  type ControlCommand,
  companionScopeKey,
  commandReview,
  approveCommand,
  base64Decode,
  isBaseSessionEvent,
  killCommand,
  mergeSessionEvents,
  nextPollAfter,
  rejectCommand,
  sanitizeSessionEvents,
  shouldStopPolling,
  steerCommand,
  RELAY_MESSAGE_MAX,
  RELAY_RECEIPTS,
  RELAY_RECEIPT_EVENTS,
  relaySignals,
  steersChanged,
  stopsOnTheWay,
  trackedCommand,
  typedAnew,
  unansweredCommands,
  type HeldSteer,
  type RelaySignal,
  type UnansweredCommand,
} from "../../lib/companion";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { radii } from "../../lib/theme";
import { useLocale, useT, errorMessage } from "../../lib/i18n";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { StatusDot } from "../../components/StatusDot";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { BrandMascot } from "../../components/BrandMascot";
import { companionMotion, companionMotionStatus } from "../../lib/brandMotion";
import { isDaemonChatSession } from "../../lib/relayChat";
import { createSealedCompanion, phoneCrypto, readableInSealed, SEALED_COMPANION, sealedSessions, type SealedCompanion, type SealedView } from "../../lib/sealedCompanion";
import { secureStorage } from "../../lib/secureStorage";
import { getRandomBytes } from "expo-crypto";
import { ExactText } from "../../components/ExactText";
import { SealedCompanionCard } from "../../components/SealedCompanionCard";
import { relayKey, relayKeyCounted, useHeldInstallation } from "../../components/PhoneInstallation";

// RN has no EventSource — this screen polls while the session is live,
// exactly like app/runs/[id].tsx does for server-orchestrated runs (see
// that file's header comment). Poll interval is faster than a run's 4s
// since a companion session is something the user is actively steering.
const POLL_INTERVAL_MS = 2500;

/** One event row — dispatches on `type`. approval-request renders the
 *  Allow/Deny decision card; everything else is a compact feed line. */
function EventRow({
  event,
  decidedActionIds,
  onDecide,
  approvalsEnabled,
  busy,
  cliSession,
  sealedText,
}: {
  /** Sealed session: the text that arrived sealed, or null while only Deny is offered. */
  sealedText?: string | null;
  /** A Stop is on its way: no decision can be sent now. */
  busy: boolean;
  cliSession: boolean;
  event: SessionEvent;
  decidedActionIds: Set<string>;
  onDecide: (actionId: string, approve: boolean) => void;
  /** Settings → "Approvals on this phone". False = watch-only companion. */
  approvalsEnabled: boolean;
}) {
  const { colors } = useTheme();
  const t = useT();
  const tr = useLocale() === "tr";

  if (event.type === "output") {
    return (
      <View
        style={{
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          borderRadius: radii.sm,
          padding: 11,
          marginBottom: 8,
        }}
      >
        <Text
          selectable
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 12,
            color: colors.textSecondary,
            lineHeight: 18,
          }}
        >
          {base64Decode(event.textB64)}
        </Text>
      </View>
    );
  }

  if (event.type === "approval-request") {
    const review = commandReview(event, cliSession);
    if (review) {
      const warnings = [
        review.destructive && (tr ? "Veri kaybı riski" : "Potentially destructive"),
        review.secret && (tr ? "Gizli bilgi açığa çıkabilir" : "Possible secret exposure"),
        review.unknown && (tr ? "Risk bilinmiyor" : "Risk unknown"),
      ].filter(Boolean);
      return (
        <View accessible style={{ marginBottom: 12, padding: 12, backgroundColor: colors.surface, borderRadius: radii.sm }}>
          <Text style={{ color: colors.textPrimary }}>
            {tr ? "Komutu bilgisayarda incele" : "Review command on computer"} {review.ref}
          </Text>
          <Text style={{ color: colors.warning, marginTop: 6 }}>{warnings.join(" · ")}</Text>
          <Text style={{ color: colors.textFaint, marginTop: 6 }}>
            {tr ? "Bu uyarılar izin vermez." : "These warnings grant no permission."}
          </Text>
        </View>
      );
    }
    const decided = decidedActionIds.has(event.actionId);
    return (
      <View
        style={{
          marginBottom: 12,
          paddingTop: 12,
          borderTopWidth: 1,
          borderTopColor: colors.glassBorder,
        }}
      >
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 14.5,
            color: colors.textPrimary,
            marginBottom: 8,
          }}
        >
          {t("companion.approvalTitle")}
        </Text>
        <ExactText
          strict
          text={sealedText === undefined ? event.dialogText : sealedText ?? t("sealed.noText")}
          style={{
            fontSize: 13,
            color: colors.textPrimary,
            fontFamily: "Inter_400Regular",
            lineHeight: 20,
            marginBottom: 12,
          }}
        />
        {decided ? (
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: colors.textFaint }}>
            {t("companion.decisionSent")}
          </Text>
        ) : !approvalsEnabled ? (
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: colors.textFaint }}>
            {t("companion.approvalsOff")}
          </Text>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
            <Button
              variant="primary"
              disabled={busy || sealedText === null}
              onPress={() => onDecide(event.actionId, true)}
            >
              {t("companion.allow")}
            </Button>
            <Pressable
              cssInterop={false}
              accessibilityRole="button"
              accessibilityLabel={t("companion.deny")}
              disabled={busy}
              accessibilityState={{ disabled: busy }}
              onPress={() => onDecide(event.actionId, false)}
              style={({ pressed }) => ({
                minHeight: 46,
                paddingHorizontal: 14,
                justifyContent: "center",
                opacity: busy ? 0.4 : pressed ? 0.6 : 1,
              })}
            >
              <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textMuted }}>
                {t("companion.deny")}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  // Opt-in / future types are never rendered in the raw feed (they are
  // filtered out before render too — this keeps the switch total).
  if (event.type !== "agent-turn" && event.type !== "audit" && event.type !== "status") return null;

  // agent-turn / audit / status — compact feed line.
  const icon = event.type === "agent-turn" ? "smart_toy" : event.type === "audit" ? "history" : "bolt";
  const label =
    event.type === "agent-turn"
      ? event.summary
      : event.type === "audit"
      ? event.summary
      : t(`companion.status.${event.state}`);

  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 8, paddingHorizontal: 2 }}>
      <Icon name={icon} size={14} color={colors.textFaint} />
      <Text style={{ flex: 1, fontFamily: "Inter_400Regular", fontSize: 12.5, color: colors.textSecondary, lineHeight: 18 }}>
        {label}
      </Text>
    </View>
  );
}

/** Sticky steer composer — mirrors app/runs/[id].tsx's SteerComposer. Kept
 *  local (not imported) since that component isn't exported from the runs
 *  screen and this screen must stay additive-only. */
function CompanionSteerComposer({
  value,
  onChange,
  onSend,
  busy,
  feedback,
  tone,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  feedback: string | null;
  /** Set for command receipts; other feedback keeps its own two colours. */
  tone?: "textMuted" | "success" | "danger";
}) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingBottom: 20,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: colors.outlineVariant,
        backgroundColor: colors.background,
      }}
    >
      {feedback ? (
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 11,
            color: tone ? colors[tone] : feedback === t("companion.commandRequested") ? colors.success : colors.danger,
            marginBottom: 6,
            paddingHorizontal: 4,
          }}
        >
          {feedback}
        </Text>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.outlineVariant,
          borderRadius: 16,
          paddingHorizontal: 14,
          paddingVertical: 9,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={t("companion.steerPlaceholder")}
          accessibilityLabel={t("companion.steerPlaceholder")}
          placeholderTextColor={colors.textFaint}
          style={{
            flex: 1,
            color: colors.textPrimary,
            fontFamily: "Inter_400Regular",
            fontSize: 13.5,
            paddingVertical: 0,
          }}
          returnKeyType="send"
          onSubmitEditing={onSend}
        />
        <Pressable
          cssInterop={false}
          onPress={onSend}
          disabled={busy || !value.trim()}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy || !value.trim(), busy }}
          accessibilityLabel={t("companion.sendSteer")}
          style={({ pressed }) => ({
            minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center",
            opacity: !value.trim() || busy ? 0.4 : pressed ? 0.8 : 1,
          })}
        >
          <LinearGradient
            colors={[colors.buttonPrimary, colors.buttonPrimary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ width: 38, height: 38, borderRadius: 11, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: colors.onPrimary, fontSize: 15, lineHeight: 18, fontFamily: "Inter_600SemiBold" }}>↑</Text>
          </LinearGradient>
        </Pressable>
      </View>
    </View>
  );
}

export default function CompanionDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const sessionId = typeof params.id === "string" ? params.id : "";
  const generation = useAppStore(s => s.sessionGeneration);
  const userId = useAppStore(s => s.user?.id ?? null);
  const tenantId = useAppStore(s => s.tenantId);
  const hydrated = useAppStore(s => s.hydrated);
  const token = useAppStore(s => s.token);
  const scope = companionScopeKey({ generation, userId, tenantId }, sessionId);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  if (!hydrated) return null;
  if (!token || !userId || !tenantId) return <Redirect href="/(auth)/login" />;
  return <CompanionDetailBody key={scope} sessionId={sessionId} scope={scope} currentScope={currentScope} />;
}

export function CompanionDetailBody({ sessionId, scope, currentScope }: { sessionId: string; scope: string; currentScope: { current: string } }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const mounted = useRef(true);
  const navigation = useNavigation();
  const visit = useRef(0);
  useLayoutEffect(() => {
    mounted.current = true;
    const unsubscribe = navigation.addListener("blur", () => { visit.current++; });
    return () => { mounted.current = false; unsubscribe(); };
  }, [navigation]);
  const current = () => mounted.current && currentScope.current === scope;
  const [metadata, setMetadata] = useState<RelaySession | null>(null);
  const [terminal, setTerminal] = useState(false);
  const actionInFlight = useRef(false);
  // The order of the last Stop: it may have ended the session, so an older command's 404 says nothing.
  const stoppedOrder = useRef(0);
  const controlEpoch = useRef(0);
  const controlFresh = useRef(false);
  const sessionAvailable = useRef(false);
  // The session is over on its own terms (not access lost): a Stop is moot then.
  const sessionOver = useRef(false);
  const pollInFlight = useRef(false);
  const approvalsOnPhone = useAppStore((s) => s.approvalsOnPhone);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const [events, setEvents] = useState<SessionEvent[]>([]);
  const currentEvents = useRef<SessionEvent[]>([]);
  const [ended, setEnded] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [decidedActionIds, setDecidedActionIds] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState({ text: "" });
  const latest = useRef(draft);
  // The command shown as "not answered yet", and how many more polls until its silence is said.
  const quiet = useRef<{ commandId: string; polls: number } | null>(null);
  // Refused words that found no room in the field, until the next edit or command: the notice names them.
  const unkept = useRef<string[]>([]);
  const edit = (text: string) => {
    if (heldSteer.current && typedAnew(heldSteer.current.message, text)) heldSteer.current = null;
    if (sending.current && typedAnew(sending.current.message, text)) sending.current.anew = true;
    unkept.current = [];
    latest.current = { text };
    setDraft(latest.current);
    setSteerMsg(null);
    quiet.current = null;
  };
  const [steerBusy, setSteerBusy] = useState(false);
  const [steerMsg, setSteerMsg] = useState<string | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => stopsOnTheWay.watch(() => redraw(n => n + 1)), []);
  const killBusy = stopsOnTheWay.has(companionScopeKey(getAuthSessionSnapshot(), sessionId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const afterRef = useRef(0);
  // Command receipts (RELAY_RECEIPTS): the turn the computer
  // last named, the commands still unanswered (`order`: when they were sent),
  // the unanswered steer whose words stand in the field (sent again it is the same command), and
  // which command the message on screen is about.
  const turn = useRef<string | null>(null);
  const awaiting = useRef(unansweredCommands(getAuthSessionSnapshot(), sessionId));
  const heldSteer = useRef<HeldSteer | null>(null);
  // The steer on its way, and whether its words were typed over meanwhile.
  const sending = useRef<{ message: string; anew: boolean } | null>(null);
  const lastOrder = useRef(Math.max(0, ...[...awaiting.current.values()].map(c => c.order)));
  // This sealed computer answers (it named a turn or gave a receipt), so its silence about a message says something.
  const answersSealed = useRef(false);
  const shownOrder = useRef(0);
  // A steer opens a new turn: the next one waits until the computer named it,
  // or a few polls, so that it does not carry the old turn.
  const steerWait = useRef<{ commandId: string; turnId: string; polls: number } | null>(null);
  const [awaitingTurn, setAwaitingTurn] = useState(false);
  const staleCommand = useRef<string | null>(null);
  const stopPolls = useRef(0);
  const over = useRef(false); // the server marked its last page
  const stopSaid = useRef<string | null>(null); // the last thing said about a Stop
  const endTold = useRef(false); // the computer's own "ended" was read: nothing follows it
  const [awaitingStop, setAwaitingStop] = useState(() => {
    // A Stop from before this screen was left, still without an answer: the server may call the session ended, the computer said nothing.
    // Told once: a Stop whose silence was said keeps nobody waiting again.
    const open = [...awaiting.current.values()].filter(c => c.command.type === "kill").at(-1);
    if (!open) return false;
    stoppedOrder.current = open.order;
    if (open.told) return false;
    stopPolls.current = 8;
    shownOrder.current = open.order;
    return true;
  });
  const [receiptTone, setReceiptTone] = useState<"textMuted" | "success" | "danger" | null>(null);

  const setText = (text: string) => {
    latest.current = { text };
    setDraft(latest.current);
  };
  useKeptText(`companion:${sessionId}`, draft.text, setText);
  const endSteerWait = () => {
    steerWait.current = null;
    setAwaitingTurn(false);
  };
  // The command line, a daemon chat and the desktop answer alike; in a sealed session the answers come sealed.
  const sendsReceipts = (session: Pick<RelaySession, "surface"> | null | undefined) =>
    RELAY_RECEIPTS && (session?.surface === "cli" || session?.surface === "desktop");
  /** Words that are neither in the field nor on screen: said where the next key does not take it away. The title says which chat they were for. */
  const chatName = metadata?.label || (metadata?.surface === "cli" ? t("companion.surfaceCli") : metadata?.surface === "desktop" ? t("companion.surfaceDesktop") : t("companion.title"));
  const chat = useRef(chatName);
  chat.current = chatName;
  const nameLost = (why: string, words: string) => Alert.alert(chat.current, `${why} “${words}”`);
  const onSignal = (signal: RelaySignal) => {
    takeSignal(signal);
    tellLeft(); // the answer to a Stop may have been the last thing waited for
  };
  const takeSignal = (signal: RelaySignal) => {
    if (signal.type === "turn") {
      turn.current = signal.turnId;
      return;
    }
    const sent = awaiting.current.get(signal.commandId);
    if (!sent) return;
    sent.answered = true;
    const { command, order } = sent;
    awaiting.current.delete(signal.commandId);
    if (heldSteer.current?.commandId === signal.commandId) heldSteer.current = null;
    if (steerWait.current?.commandId === signal.commandId) endSteerWait();
    if (command.type === "kill") {
      // An earlier Stop is settled with this one: its silence is no news any more.
      for (const c of awaiting.current.values()) if (c.command.type === "kill" && c.order < order) c.told = true;
      if (![...awaiting.current.values()].some(c => c.command.type === "kill" && c.order > order)) {
        // The signals are out. What could not be confirmed, or was ended by force, is told before the computer ends the session.
        const wait = signal.outcome === "signalled" && !endTold.current;
        stopPolls.current = wait ? 12 : 0; // about 30 s
        setAwaitingStop(wait);
      }
    } else {
      const stale = signal.outcome === "refused_stale_turn";
      // The receipt names the turn after handling, unless a newer turn event was already seen.
      if (command.turnId && turn.current === command.turnId && (stale || signal.turnId)) turn.current = signal.turnId ?? null;
      // Arrived, although the server's answer did not: the same words must not be sent twice.
      if (signal.outcome === "written" && latest.current === sent.draft) setText("");
      if (signal.outcome.startsWith("refused_")) {
        // Not used: keep the words for a deliberate resend; never retarget them by itself.
        staleCommand.current = command.commandId;
        if (!latest.current.text) setText(command.message);
        if (latest.current.text.trim() !== command.message) unkept.current.push(command.message);
      }
    }
    // A late answer to an older command never replaces what is said about a newer one. Words that are not back in the field are named beside it.
    if (order < shownOrder.current) {
      if (command.type === "steer" && signal.outcome !== "written" && latest.current.text.trim() !== command.message)
        nameLost(t(`companion.receipt.${signal.outcome}`), command.message);
      return;
    }
    shownOrder.current = order;
    quiet.current = null;
    const message = [t(`companion.receipt.${signal.outcome}`),
      ...(signal.outcome.startsWith("refused_") ? unkept.current.map(words => `“${words}”`) : [])].join(" ");
    if (command.type === "kill") stopSaid.current = message;
    setReceiptTone(signal.outcome === "written" || signal.outcome === "signalled" ? "success" : "danger");
    setSteerMsg(message);
    announceCommand(message);
  };

  // ONY-15: a sealed session. The channel lives as long as this screen shows the session.
  const lastingKey = useHeldInstallation();
  const channel = useRef<SealedCompanion | null>(null);
  const [link, setLink] = useState<{ view: SealedView; companion: SealedCompanion } | null>(null);
  const sealed = SEALED_COMPANION && metadata?.sealed === true;
  useEffect(() => { if (sealed) void channel.current?.load(); }, [sealed, lastingKey]);
  useEffect(() => () => { channel.current?.close(); channel.current = null; }, []);
  const openChannel = () => {
    if (channel.current) return channel.current;
    const owner = getAuthSessionSnapshot();
    const mine = () => current() && isAuthSessionCurrent(owner);
    // The access token may have been refreshed since: same owner, newest bearer.
    const bearer = () => {
      const now = getAuthSessionSnapshot().token;
      if (!mine() || !now) throw new Error("Unavailable");
      return now;
    };
    let answered: { forceCloud?: boolean } = {};
    return channel.current = createSealedCompanion({
      sessionId, tenantId: owner.tenantId!, userId: owner.userId!, crypto: phoneCrypto(getRandomBytes), store: secureStorage,
      phone: relayKey, counted: relayKeyCounted,
      peers: async () => api.relaySealedPeers(bearer(), sessionId),
      post: async (frame, sending, tapped) => {
        // A join that follows a tap asks about offline mode itself; a command was already asked. A later join happens by
        // itself and goes with the last answer, never with a question out of nowhere: if it may not go, the card offers a try.
        const send = (opts: typeof sending) => api.sendRelayCommand(bearer(), sessionId, frame, opts);
        const joining = async (opts?: { forceCloud?: boolean }) => {
          const result = await send({ ...opts, canReplayAfterRefresh: mine });
          answered = opts ?? {};
          return result;
        };
        const joined = sending ? null : tapped ? await withOfflineFallback(joining) : { ran: true as const, result: await joining(answered) };
        const answer = sending ? await send(sending) : joined?.ran ? joined.result : null;
        if (answer?.success !== true) throw new ApiError(0, "Missing command acknowledgement");
      },
      onView: view => {
        if (!mine() || !channel.current) return;
        // The computer has a new key. A Yes under the old one may never have been read there: its question can be answered again.
        if (view.step === "waiting") setDecidedActionIds(new Set());
        setLink({ view, companion: channel.current });
      },
      onSignals: signals => {
        if (!mine() || !RELAY_RECEIPTS) return;
        answersSealed.current = true;
        signals.forEach(onSignal);
      },
      onEvents: opened => {
        if (!mine()) return; // a retired session has closed its channel
        currentEvents.current = mergeSessionEvents(currentEvents.current, opened);
        // A new array also for a question's text alone: its row reads it from the channel.
        setEvents([...currentEvents.current]);
      },
    });
  };

  const retireSession = useCallback((why: string) => {
    // The field goes with the session: what stood in it is named. A message on its way speaks for its own words.
    const left = latest.current.text.trim();
    if (left && sending.current?.message !== left) nameLost(why, left);
    // Nothing is read here any more: a message that still waits for its answer is told now.
    for (const { command, polls } of awaiting.current.values()) if (command.type === "steer" && polls) nameLost(t("companion.receipt.no_answer"), command.message);
    channel.current?.close();
    channel.current = null;
    setLink(null);
    sessionAvailable.current = false;
    controlFresh.current = false;
    currentEvents.current = [];
    afterRef.current = 0;
    setTerminal(true);
    setMetadata(null);
    setEvents([]);
    latest.current = { text: "" };
    setDraft(latest.current);
    setSteerMsg(null);
    quiet.current = null;
    turn.current = null;
    awaiting.current.clear();
    steersChanged();
    heldSteer.current = null;
    endSteerWait();
    stopPolls.current = 0;
    setAwaitingStop(false);
  }, []);

  const killOnItsWay = () => stopsOnTheWay.has(companionScopeKey(getAuthSessionSnapshot(), sessionId));
  const tellSilentSteer = (silent: UnansweredCommand) => {
    const { command } = silent;
    if (command.type !== "steer") return;
    silent.polls = 0;
    silent.told = true;
    if (quiet.current?.commandId === command.commandId) quiet.current = null;
    if (silent.readable && !over.current) {
      // The next key, or what is said about something newer, would take the notice away: then it is said beside it.
      if (latest.current.text.trim() || silent.order < shownOrder.current ||
        [...awaiting.current.values()].some(c => c.order > silent.order && c.polls)) return nameLost(t("companion.receipt.no_answer"), command.message);
      const said = `${t("companion.receipt.no_answer")} “${command.message}”`;
      shownOrder.current = silent.order;
      setReceiptTone("danger");
      setSteerMsg(said);
      announceCommand(said);
      return;
    }
    if (over.current) unkept.current.push(command.message); // no field is drawn any more
    else if (!latest.current.text) {
      setText(command.message);
      silent.draft = latest.current; // a late "written" takes them away again
      if (silent.order > stoppedOrder.current) heldSteer.current = command;
    } else if (latest.current.text.trim() !== command.message) unkept.current.push(command.message);
    const message = [t("companion.receipt.no_answer"), ...unkept.current.map(words => `“${words}”`)].join(" ");
    // At the end, or while what came of a later Stop is on screen, both are said in one notice.
    const stop = over.current || (silent.order < stoppedOrder.current && shownOrder.current === stoppedOrder.current) ? stopSaid.current : null;
    setReceiptTone("danger");
    setSteerMsg([stop === message ? null : stop, message].filter(Boolean).join(" "));
    announceCommand(message);
  };
  // Nothing is read any more: a message that still waits is told now. An answer that is only being opened still replaces it.
  const tellLeft = () => {
    if (!over.current || stopPolls.current > 0 || killOnItsWay()) return;
    for (const left of [...awaiting.current.values()]) if (left.polls || quiet.current?.commandId === left.command.commandId) tellSilentSteer(left);
  };

  // The wait for a Stop's answer is over. Without one that is always said, once, whatever was typed or sent since.
  const tellSilentStop = () => {
    const silent = [...awaiting.current.values()].filter(c => c.command.type === "kill" && !c.told);
    if (!silent.length) return;
    for (const stop of silent) stop.told = true;
    // Something newer is on screen: the text has to name the Stop.
    const message = t(silent.at(-1)!.order < shownOrder.current ? "relayChat.stopUnknown" : "companion.receipt.no_answer");
    stopSaid.current = message;
    shownOrder.current = Math.max(shownOrder.current, silent.at(-1)!.order); // an older message's silence is said beside it
    setReceiptTone("danger");
    setSteerMsg(message);
    announceCommand(message);
  };

  const poll = useCallback(async (signal?: AbortSignal) => {
    if (!token || !sessionId || !current() || pollInFlight.current) return;
    pollInFlight.current = true;
    const owner = getAuthSessionSnapshot();
    const epoch = controlEpoch.current;
    const valid = () => current() && epoch === controlEpoch.current && isAuthSessionCurrent(owner) && !signal?.aborted;
    try {
      // Before the first list answer the surface is unknown: opt in, or the replayed turn is lost.
      const include = [...((metadata ? sendsReceipts(metadata) : RELAY_RECEIPTS) ? RELAY_RECEIPT_EVENTS : []),
        ...(SEALED_COMPANION && (!metadata || metadata.sealed) ? ["sealed"] : [])];
      const result = await api.pollRelayEvents(token, sessionId, afterRef.current, include.length ? { signal, include } : { signal });
      if (!valid()) return;
      // Navigation query strings are never trusted as private metadata.
      let status = metadata?.status;
      let session = metadata;
      if (!metadata) {
        const list = await api.listRelaySessions(token, { signal });
        if (!valid()) return;
        const found = list.sessions.find(session => session.sessionId === sessionId);
        if (!found) throw new ApiError(404, "Session unavailable");
        status = found.status;
        session = found;
        if (SEALED_COMPANION) {
          const seen = sealedSessions(secureStorage, { tenantId: owner.tenantId!, userId: owner.userId! });
          if (found.sealed === true) await seen.add(sessionId);
          // Sealed once is sealed for good: the server cannot take it back.
          else if (await seen.has(sessionId)) session = { ...found, sealed: true };
          if (!valid()) return;
        }
        setMetadata(session);
      }
      afterRef.current = nextPollAfter(afterRef.current, result);
      // In a sealed session only the computer's sealed receipts count; a readable one could only be the server's word.
      if (sendsReceipts(session) && !(SEALED_COMPANION && session?.sealed)) relaySignals(result.events).forEach(onSignal);
      if (stopPolls.current === 0 && quiet.current && --quiet.current.polls <= 0) {
        const silent = awaiting.current.get(quiet.current.commandId);
        quiet.current = null;
        if (silent) {
          silent.told = true;
          setReceiptTone("danger");
          setSteerMsg(t("companion.receipt.no_answer"));
          announceCommand(t("companion.receipt.no_answer"));
        }
      }
      // A message can be dropped without a word (a sealed one the computer cannot open, a readable one it never fetched), and only this
      // phone can say so: whatever was typed or sent since. Readable words are named. Sealed ones come back or are named; sent again from
      // the field they are the same command, which a computer that answers does not do twice, unless a Stop came between.
      // While a Stop is on its way or waits for its answer this waits as well.
      if (stopPolls.current === 0 && !killOnItsWay()) for (const silent of [...awaiting.current.values()]) if (silent.polls && --silent.polls <= 0) tellSilentSteer(silent);
      const wait = steerWait.current;
      if (wait && (turn.current !== wait.turnId || --wait.polls <= 0)) endSteerWait();
      // A Stop ends the session before the computer answers: poll a few more times for its receipt.
      // A daemon chat goes on after a Stop; the wait ends all the same.
      if (stopPolls.current > 0 && --stopPolls.current === 0) {
        setAwaitingStop(false);
        tellSilentStop();
      }
      // Unknown or malformed event types (a newer relay/daemon) are skipped,
      // as are opt-in types this feed does not render; the cursor above still
      // moves past them.
      const isSealed = SEALED_COMPANION && session?.sealed === true;
      const known = sanitizeSessionEvents(result.events).filter(e => isBaseSessionEvent(e) && (!isSealed || readableInSealed(e)));
      // Frames that were kept back come only when the session is read again from the start.
      if (isSealed && openChannel().receive(result.events, result.sealed === "refused")) afterRef.current = 0;
      if (known.length > 0) {
        currentEvents.current = mergeSessionEvents(currentEvents.current, known);
        setEvents(currentEvents.current);
      }
      if (shouldStopPolling(result)) {
        over.current = true;
        setEnded(true);
      }
      if (known.some(e => e.type === "status" && e.state === "ended")) {
        endTold.current = true;
        if (![...awaiting.current.values()].some(c => c.command.type === "kill")) {
          stopPolls.current = 0;
          setAwaitingStop(false);
        }
      }
      tellLeft();
      // An ended event hides controls immediately. Only the top-level flag stops polling.
      const latestStatus = currentEvents.current.slice().reverse().find(e => e.type === "status");
      const available = !result.ended && (latestStatus?.state ?? status) !== "ended";
      if (!available && sessionAvailable.current) controlEpoch.current++;
      sessionAvailable.current = available;
      sessionOver.current = !available;
      controlFresh.current = available;
      setLoadedOnce(true);
      setTerminal(false);
      setLoadError(null);
    } catch (e) {
      if (!valid()) return;
      setLoadedOnce(true);
      controlEpoch.current++;
      controlFresh.current = false;
      setSteerBusy(false); // a Stop on its way stays busy until its own answer
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        retireSession(errorMessage(e));
      }
      setLoadError(errorMessage(e));
      throw e;
    } finally {
      pollInFlight.current = false;
      steersChanged();
    }
  }, [token, sessionId, metadata, retireSession]);

  // Polls on focus + every POLL_INTERVAL_MS while focused & foregrounded;
  // stops (and cleans up its interval) on blur, background, unmount, or once
  // `ended` flips true (enabled goes false -> useFocusPoll tears the timer
  // down — see lib/useFocusPoll.ts).
  useFocusPoll(poll, { intervalMs: POLL_INTERVAL_MS, enabled: Boolean(sessionId) && (!ended || awaitingStop) && !terminal });

  // Live status: prefer the latest `status` event seen in the stream; fall
  // back to the status the list screen had at navigation time (there is no
  // GET /relay/sessions/:id to re-fetch it from).
  const liveStatus = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === "status") return e.state;
    }
    return metadata?.status;
  }, [events, metadata?.status]);

  const isLive = loadedOnce && metadata !== null && !terminal && !ended && liveStatus !== "ended";
  const controlsFresh = isLive && !loadError;
  const composing = controlsFresh && approvalsOnPhone && (!sealed || link?.view.step === "open");
  // Preserve existing control behavior above; the decoration needs evidence
  // and must never treat a missing navigation status as active work.
  const motionStatus = useMemo(() => companionMotionStatus(events), [events]);
  const motionState = companionMotion(motionStatus, ended);
  const motionLabel = ended || motionStatus === "ended"
    ? t("companion.status.ended")
    : motionStatus === "running" || motionStatus === "idle"
      ? t(`companion.status.${motionStatus}`)
      : t("companion.noEvents");

  const commandError = (error: unknown) => {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
      controlEpoch.current++;
      retireSession(errorMessage(error));
      setLoadError(errorMessage(error));
    }
    return error instanceof ApiError && error.status === 0 ? t("companion.commandUnknown") : errorMessage(error);
  };
  // A Stop that did not go through is always said, also after leaving the screen.
  const stopFailed = (owner: ReturnType<typeof getAuthSessionSnapshot>, message: string) => {
    if (isAuthSessionCurrent(owner) && !sessionOver.current) Alert.alert(t("common.error"), message);
  };
  const dispatch = async (command: ControlCommand, started = visit.current) => {
    const stopping = command.type === "kill";
    // A Stop never waits behind another command: it has its own lock, which outlives this screen.
    const stopKey = companionScopeKey(getAuthSessionSnapshot(), sessionId);
    if (!token || !sessionId || (!stopping && !current()) || stopsOnTheWay.has(stopKey) ||
      (!stopping && actionInFlight.current) || (command.type === "steer" && steerWait.current)) return;
    const owner = getAuthSessionSnapshot();
    const revision = controlEpoch.current;
    const valid = () => current() && isAuthSessionCurrent(owner);
    const canSend = () => valid() && navigation.isFocused() && started === visit.current &&
      // A failed poll says nothing about a Stop.
      (stopping || revision === controlEpoch.current) && useAppStore.getState().approvalsOnPhone &&
      (stopping ? sessionAvailable.current : controlFresh.current) &&
      (command.type !== "steer" || (latest.current === draft && !!aiConsentAt &&
        aiConsentAt === useAppStore.getState().aiConsentAt));
    // Nothing else is sent (or sent again) while a Stop is on its way.
    let heldByStop = false;
    const maySend = () => {
      heldByStop = !stopping && stopsOnTheWay.has(stopKey);
      return canSend() && !heldByStop;
    };
    // The Stop question may have been open while the access token was refreshed.
    const bearer = stopping ? owner.token : token;
    if (!bearer || owner.token !== bearer || !canSend()) {
      if (stopping) stopFailed(owner, t("companion.stopNotSent"));
      return;
    }
    if (stopping) stopsOnTheWay.add(stopKey);
    else actionInFlight.current = true;
    if (command.type === "steer") {
      unkept.current = [];
      setSteerBusy(true);
      setSteerMsg(null);
      quiet.current = null;
    }
    const tracked = sendsReceipts(metadata) && (command.type === "steer" || command.type === "kill")
      ? trackedCommand(command, turn.current, heldSteer.current) : null;
    // The same message once more: what is known about its first sending holds until this one goes out.
    const held = heldSteer.current;
    const before = held && tracked === held ? awaiting.current.get(held.commandId) : undefined;
    const field = latest.current;
    const stoppedBefore = stoppedOrder.current;
    const quietBefore = quiet.current;
    const notSent = () => {
      if (!tracked || sent?.answered) return;
      if (tracked !== held) awaiting.current.delete(tracked.commandId);
      else if (before) awaiting.current.set(tracked.commandId, before);
      if (stopping) {
        // No Stop after all: what was unanswered before it is that still.
        if (stoppedOrder.current === order) stoppedOrder.current = stoppedBefore;
        if (!quiet.current) quiet.current = quietBefore;
        // Words that still stand in the field as they were sent, without an answer: sent again they are that message.
        const unanswered = [...awaiting.current.values()].filter(c => c.command.type === "steer" && c.draft === latest.current && c.order > stoppedBefore).at(-1);
        if (held && latest.current === field) heldSteer.current = held;
        else if (unanswered?.command.type === "steer" && !actionInFlight.current) heldSteer.current = unanswered.command;
      } else if (held && !onItsWay.anew && order > stoppedOrder.current) heldSteer.current = held;
    };
    const order = ++lastOrder.current;
    let posted = false;
    const onItsWay = { message: command.type === "steer" ? command.message : "", anew: false };
    if (command.type === "steer") sending.current = onItsWay;
    if (stopping) {
      stoppedOrder.current = order;
      quiet.current = null;
      heldSteer.current = null; // the same words after a Stop are meant anew
    }
    // Listed before sending: the receipt may be polled before the answer arrives.
    const sent: UnansweredCommand | null = tracked && { command: tracked, order, answered: false, draft };
    if (sent) awaiting.current.set(sent.command.commandId, sent);
    steersChanged();
    if (command.type === "steer") {
      heldSteer.current = null;
      shownOrder.current = order;
    }
    const answered = () => sent?.answered === true;
    try {
      const outcome = await withOfflineFallback((opts) => {
        if (!maySend()) throw new Error("Command no longer available");
        const readable = () => {
          posted = true;
          return api.sendRelayCommand(bearer, sessionId, tracked ?? command, { ...opts, canReplayAfterRefresh: maySend })
            .catch(e => { if (e instanceof OfflineBlockedError) posted = false; throw e; });
        };
        if (!sealed || (command.type !== "steer" && command.type !== "approve")) return readable();
        const companion = channel.current;
        if (!companion) throw new Error("Command no longer available");
        const how = { ...opts, canReplayAfterRefresh: maySend };
        // The server cannot measure a sealed message, and the computer drops a longer one without a word.
        if (command.type === "steer" && command.message.length > RELAY_MESSAGE_MAX) throw new ApiError(400, "Message too long");
        if (command.type === "steer") {
          const ids = tracked?.type === "steer" ? { commandId: tracked.commandId, ...(tracked.turnId ? { turnId: tracked.turnId } : {}) } : {};
          return companion.steer(command.message, how, ids).then((): Awaited<ReturnType<typeof readable>> => ({ success: true, ...(tracked ? { commandId: tracked.commandId } : {}) }));
        }
        // A Yes has two halves: the computer needs the sealed one, the server records the readable one.
        return companion.approve(command.actionId, how).then(() => {
          if (!maySend()) throw new Error("Command no longer available");
          return readable();
        });
      });
      if (!outcome.ran) return notSent();
      if (outcome.result?.success !== true) throw new ApiError(0, "Missing command acknowledgement");
      if (sent && stopping) sent.told = undefined; // the wait of an earlier Stop may have ended meanwhile; this one starts now
      if (sent && sealed && command.type === "steer" && answersSealed.current && !sent.answered) sent.polls = 8;
      // Readable: the relay took it and answers with receipts (it named the command).
      if (sent && !sealed && command.type === "steer" && !sent.answered && outcome.result.commandId === sent.command.commandId) {
        sent.polls = 8;
        sent.readable = true;
        // The session was taken away meanwhile, and what waited in it with it.
        if (valid() && !awaiting.current.has(sent.command.commandId)) nameLost(t("companion.receipt.no_answer"), command.message);
      }
      if (!valid()) return;
      // No commandId in the answer: the relay has receipts off.
      const received = tracked !== null && outcome.result.commandId === tracked.commandId;
      const receipted = received && answered();
      // A Stop ends the session, possibly before this answer: still say that it was sent.
      const notify = received && command.type === "kill" && !receipted
        ? navigation.isFocused() && started === visit.current : canSend();
      if (tracked && !received) awaiting.current.delete(tracked.commandId);
      // Something newer is on screen (a Stop): an older message clears its words, not that text.
      const overtaken = order < shownOrder.current;
      if (command.type === "steer" && latest.current === draft && !(receipted && staleCommand.current === tracked!.commandId)) {
        // The receipt's message is already on screen; clearing must not take it away.
        if (receipted || overtaken) setText("");
        else edit("");
      }
      if (command.type === "approve" || command.type === "reject") {
        setDecidedActionIds(prev => new Set([...prev, command.actionId].slice(-500)));
      }
      if (received && !receipted && command.type === "kill") {
        stopPolls.current = 8;
        setAwaitingStop(true);
      }
      if (received && !receipted && tracked.type === "steer" && tracked.turnId) {
        steerWait.current = { commandId: tracked.commandId, turnId: tracked.turnId, polls: 4 };
        setAwaitingTurn(true);
      }
      if (!notify || receipted || overtaken) return;
      const decision = command.type === "approve" || command.type === "reject";
      const message = t(decision ? "companion.decisionSent" : received
        ? outcome.result.duplicate ? "companion.receipt.duplicate" : "companion.receipt.waiting" : "companion.commandRequested");
      if (!decision) {
        shownOrder.current = order;
        setReceiptTone(received ? "textMuted" : null);
        quiet.current = received && !stopping && !sent?.polls ? { commandId: tracked.commandId, polls: 8 } : null; // about 20 s; a Stop has its own wait
        setSteerMsg(message);
      }
      announceCommand(message);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      if (tracked) {
        // The computer already answered: that is the truth, not the lost server answer.
        if (answered()) return;
        // Without a refusal from the server the command may still arrive: keep listening for its receipt.
        const status = e instanceof ApiError ? e.status : 0;
        if ((status !== 0 && status < 500) || (stopping && !posted)) notSent();
        else if (tracked.type === "steer" && !onItsWay.anew && order > stoppedOrder.current) heldSteer.current = tracked;
        // It never left the phone: nothing is open.
        if (sent && !posted && !sealed && !(e instanceof ApiError)) sent.told = true;
      }
      // Held back by a Stop: nothing was lost, the words and the question are still there.
      const notify = canSend() && !heldByStop;
      const failure = e instanceof ApiError ? e.status : null;
      if (stopping && (!notify || failure === 404 || failure === 401)) { // a 401 text speaks of the sign-in, not of the Stop
        // Over already: a refused Stop changes nothing, and the feed stays.
        if (failure === 404 && sessionOver.current) return;
        // Left, switched off or access lost meanwhile. Without an answer it may still have arrived, and a 404
        // is also what a session answers that an earlier Stop has ended.
        if (valid() && (failure === 403 || failure === 404)) commandError(e);
        stopFailed(owner, t(failure === 0 || failure === 404 || (failure ?? 0) >= 500 ? "companion.commandUnknown" : "companion.stopNotSent"));
        return;
      }
      // The field was used for something else meanwhile, or the screen was left: the words are named, or they are gone without a word.
      // A refusal that retires the session below takes the field with it, so there the words are named too.
      const fieldGoes = [401, 403, 404].includes(failure ?? 0) && (notify || (valid() && failure !== 401)) && !(failure === 404 && order < stoppedOrder.current);
      if (command.type === "steer" && isAuthSessionCurrent(owner) && (fieldGoes || (!notify && (!current() || latest.current.text.trim() !== command.message)))) {
        nameLost(!(e instanceof ApiError) ? t("relayChat.sendFailed") : e.status === 0 ? t("companion.commandUnknown") : errorMessage(e), command.message);
        if (sent) sent.told = true;
      }
      // The Stop sent after it may have ended the session: that is no loss of access.
      if (!stopping && failure === 404 && order < stoppedOrder.current) return;
      // A vetoed refresh can surface the original 401. A real denial still
      // retires private data even if the originating draft or visit changed.
      if (!notify && !(valid() && e instanceof ApiError && [403, 404].includes(e.status))) return;
      const message = commandError(e);
      if (!notify) return;
      if (command.type === "steer" && order < shownOrder.current) return; // its words are still in the field
      if (command.type === "steer") {
        setReceiptTone(null);
        setSteerMsg(message);
        if (sent) sent.told = true;
        quiet.current = null;
        announceCommand(message);
      } else Alert.alert(t("common.error"), message);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      if (stopping) stopsOnTheWay.delete(stopKey);
      else actionInFlight.current = false;
      if (valid()) tellLeft(); // the last page may have been read while this was on its way
      if (sending.current === onItsWay) sending.current = null;
      if (valid() && command.type === "steer") setSteerBusy(false);
      steersChanged();
    }
  };

  const sendSteer = async () => {
    if (!current() || !draft.text.trim() || latest.current !== draft) return;
    if (!useAppStore.getState().aiConsentAt) {
      setConsentSheetVisible(true);
      return;
    }
    await dispatch(steerCommand(draft.text.trim()));
  };

  const decide = async (actionId: string, approve: boolean) => {
    if (decidedActionIds.has(actionId)) return;
    await dispatch(approve ? approveCommand(actionId) : rejectCommand(actionId));
  };

  const confirmKill = () => {
    if (!current() || !isLive || !navigation.isFocused() || !useAppStore.getState().approvalsOnPhone) return;
    const started = visit.current;
    const owner = getAuthSessionSnapshot();
    Alert.alert(t("companion.killTitle"), t("companion.killBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("companion.kill"), style: "destructive", onPress: () => isAuthSessionCurrent(owner)
        ? dispatch(killCommand(), started) : undefined },
    ]);
  };

  // Daemon chat session (plan 1.4) reached on its raw feed — offer the chat view.
  // Label/surface come from the metadata fetched under the current owner.
  const isDaemonChat = isDaemonChatSession({ label: metadata?.label });
  const openAsChat = () => {
    if (!sessionId || !current()) return;
    const q = new URLSearchParams();
    q.set("surface", metadata?.surface ?? "cli");
    if (metadata?.label) q.set("label", metadata.label);
    q.set("status", ended ? "ended" : liveStatus ?? "active");
    router.push(`/companion/chat/${sessionId}?${q.toString()}` as never);
  };

  const headerTitle = chatName;

  if (!sessionId) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <MeshBackground />
        <BackHeader title={t("companion.title")} />
        <EmptyState icon="bolt" title={t("companion.noEvents")} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
    >
      <MeshBackground />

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
              {headerTitle}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              {liveStatus === "running" && isLive ? <StatusDot status="running" size={6} ping /> : null}
              <Text
                numberOfLines={1}
                style={{ fontFamily: "Inter_400Regular", fontSize: 10.5, color: colors.textFaint }}
              >
                {metadata?.cwd || (liveStatus ? t(`companion.status.${liveStatus}`) : t("companion.noEvents"))}
              </Text>
            </View>
          </View>
        }
        trailing={
          <Pressable
            cssInterop={false}
            onPress={confirmKill}
            disabled={killBusy || !isLive || !approvalsOnPhone}
            accessibilityState={{ busy: killBusy, disabled: killBusy || !isLive || !approvalsOnPhone }}
            accessibilityRole="button"
            accessibilityLabel={t("companion.kill")}
            style={({ pressed }) => ({
              opacity: killBusy || !isLive ? 0.4 : pressed ? 0.7 : 1,
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingVertical: 7,
              paddingHorizontal: 11,
              borderRadius: 999,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.danger + "4D",
            })}
          >
            <Icon name="power_settings_new" size={14} color={colors.danger} />
            <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12, color: colors.danger }}>
              {t("companion.kill")}
            </Text>
          </Pressable>
        }
      />

      {isDaemonChat ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8, alignItems: "flex-start" }}>
          <Pressable
            onPress={openAsChat}
            accessibilityRole="button"
            accessibilityLabel={t("relayChat.openChat")}
            style={{
              paddingVertical: 7,
              paddingHorizontal: 12,
              borderRadius: 999,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.glassBorder,
            }}
          >
            <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12.5, color: colors.textPrimary }}>
              {t("relayChat.openChat")}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {loadedOnce && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 8 }}>
          <BrandMascot state={motionState} size={80} />
          <Text style={{ flex: 1, fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
            {motionLabel}
          </Text>
        </View>
      )}

      {sealed && link && isLive ? <SealedCompanionCard {...link} /> : null}
      {SEALED_COMPANION && metadata && !sealed ? <Text style={{ color: colors.textMuted, paddingHorizontal: 16, paddingBottom: 8 }}>{t("sealed.notPrivate")}</Text> : null}
      <Text accessibilityRole="text" style={{ color: colors.textMuted, paddingHorizontal: 16, paddingBottom: 8 }}>{t("companion.historyLimited")}</Text>
      {steerMsg && !composing ? (
        <Text accessibilityRole="alert" style={receiptTone ? { color: colors[receiptTone], paddingHorizontal: 16 } : undefined}>{steerMsg}</Text>
      ) : null}
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: isLive ? 16 : 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {loadError && events.length > 0 ? (
          <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 12 }}>
            {loadError}
          </Text>
        ) : null}
        {!loadedOnce ? (
          <>
            <Skeleton height={60} radius={radii.md} style={{ marginBottom: 10 }} />
            <Skeleton height={120} radius={radii.md} />
          </>
        ) : events.length === 0 ? (
          <View style={{ marginTop: 24 }}>
            <EmptyState
              icon="bolt"
              title={loadError ? t("common.error") : t("companion.noEvents")}
              description={loadError ?? undefined}
              actionLabel={loadError ? t("common.retry") : undefined}
              onAction={loadError ? () => { void poll().catch(() => {}); } : undefined}
            />
          </View>
        ) : (
          events.map((e) => (
            <EventRow
              key={e.seq}
              event={e}
              cliSession={metadata?.surface === "cli" && metadata.sessionId === sessionId && e.sessionId === sessionId}
              approvalsEnabled={approvalsOnPhone && controlsFresh}
              busy={killBusy}
              decidedActionIds={decidedActionIds}
              onDecide={decide}
              sealedText={sealed && e.type === "approval-request" ? link?.companion.dialog(e) ?? null : undefined}
            />
          ))
        )}
      </ScrollView>

      {composing ? (
        <CompanionSteerComposer
          value={draft.text}
          onChange={edit}
          onSend={sendSteer}
          busy={steerBusy || awaitingTurn || killBusy}
          feedback={steerMsg ?? (awaitingTurn ? t("companion.receipt.waiting") : null)}
          tone={(steerMsg === null && awaitingTurn ? "textMuted" : receiptTone) ?? undefined}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}
