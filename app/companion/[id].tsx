import { useTheme } from "../../lib/useTheme";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useAppStore } from "../../lib/store";
import { api, type SessionEvent } from "../../lib/api";
import {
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
} from "../../lib/companion";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { radii } from "../../lib/theme";
import { useT, errorMessage } from "../../lib/i18n";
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
}: {
  event: SessionEvent;
  decidedActionIds: Set<string>;
  onDecide: (actionId: string, approve: boolean) => void;
  /** Settings → "Approvals on this phone". False = watch-only companion. */
  approvalsEnabled: boolean;
}) {
  const { colors } = useTheme();
  const t = useT();

  if (event.type === "output") {
    return (
      <View
        style={{
          backgroundColor: colors.voidSurface,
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
        <Text
          style={{
            fontSize: 13,
            color: colors.warning,
            fontFamily: "Inter_400Regular",
            lineHeight: 20,
            marginBottom: 12,
          }}
        >
          {event.dialogText}
        </Text>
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
              onPress={() => onDecide(event.actionId, true)}
            >
              {t("companion.allow")}
            </Button>
            <Pressable
              cssInterop={false}
              accessibilityRole="button"
              accessibilityLabel={t("companion.deny")}
              onPress={() => onDecide(event.actionId, false)}
              style={({ pressed }) => ({
                minHeight: 46,
                paddingHorizontal: 14,
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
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
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  feedback: string | null;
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
        borderTopColor: colors.steelHighlight,
        backgroundColor: colors.voidBase,
      }}
    >
      {feedback ? (
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 11,
            color: feedback === t("companion.steerSent") ? colors.success : colors.danger,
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
          borderColor: colors.steelHighlight,
          borderRadius: 16,
          paddingHorizontal: 14,
          paddingVertical: 9,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={t("companion.steerPlaceholder")}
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
          accessibilityLabel={t("companion.sendSteer")}
          style={({ pressed }) => ({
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
  const { colors } = useTheme();
  const t = useT();
  const params = useLocalSearchParams<{
    id: string;
    surface?: string;
    label?: string;
    cwd?: string;
    status?: string;
  }>();
  const sessionId = params.id;
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const approvalsOnPhone = useAppStore((s) => s.approvalsOnPhone);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [ended, setEnded] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [decidedActionIds, setDecidedActionIds] = useState<Set<string>>(new Set());
  const [steer, setSteer] = useState("");
  const [steerBusy, setSteerBusy] = useState(false);
  const [steerMsg, setSteerMsg] = useState<string | null>(null);
  const [killBusy, setKillBusy] = useState(false);
  const afterRef = useRef(0);

  const poll = useCallback(async () => {
    if (!token || !sessionId) return;
    try {
      const result = await api.pollRelayEvents(token, sessionId, afterRef.current);
      afterRef.current = nextPollAfter(afterRef.current, result);
      // Unknown or malformed event types (a newer relay/daemon) are skipped,
      // as are opt-in types this feed does not render; the cursor above still
      // moves past them.
      const known = sanitizeSessionEvents(result.events).filter(isBaseSessionEvent);
      if (known.length > 0) {
        setEvents((prev) => mergeSessionEvents(prev, known));
      }
      if (shouldStopPolling(result)) setEnded(true);
    } finally {
      setLoadedOnce(true);
    }
  }, [token, sessionId]);

  // Polls on focus + every POLL_INTERVAL_MS while focused & foregrounded;
  // stops (and cleans up its interval) on blur, background, unmount, or once
  // `ended` flips true (enabled goes false -> useFocusPoll tears the timer
  // down — see lib/useFocusPoll.ts).
  useFocusPoll(poll, { intervalMs: POLL_INTERVAL_MS, enabled: Boolean(sessionId) && !ended });

  // Live status: prefer the latest `status` event seen in the stream; fall
  // back to the status the list screen had at navigation time (there is no
  // GET /relay/sessions/:id to re-fetch it from).
  const liveStatus = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === "status") return e.state;
    }
    return params.status ?? "running";
  }, [events, params.status]);

  const isLive = !ended && liveStatus !== "ended";
  // Preserve existing control behavior above; the decoration needs evidence
  // and must never treat a missing navigation status as active work.
  const motionStatus = useMemo(() => companionMotionStatus(events, params.status), [events, params.status]);
  const motionState = companionMotion(motionStatus, ended);
  const motionLabel = ended || motionStatus === "ended"
    ? t("companion.status.ended")
    : motionStatus === "running" || motionStatus === "idle"
      ? t(`companion.status.${motionStatus}`)
      : t("companion.noEvents");

  const sendSteer = async () => {
    if (!token || !sessionId || !steer.trim()) return;
    // Apple 5.1.2(i): steering feeds new user text into a live agent loop —
    // gate on AI consent, same as app/runs/[id].tsx's sendSteer/sendAnswer.
    if (aiConsentAt === null) {
      setConsentSheetVisible(true);
      return;
    }
    setSteerBusy(true);
    setSteerMsg(null);
    try {
      const outcome = await withOfflineFallback((opts) =>
        api.sendRelayCommand(token, sessionId, steerCommand(steer.trim()), opts),
      );
      if (!outcome.ran) {
        setSteerBusy(false);
        return;
      }
      setSteer("");
      setSteerMsg(t("companion.steerSent"));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setSteerMsg(errorMessage(e, t("companion.steerFailed")));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setSteerBusy(false);
    }
  };

  const decide = async (actionId: string, approve: boolean) => {
    if (!token || !sessionId) return;
    try {
      const outcome = await withOfflineFallback((opts) =>
        api.sendRelayCommand(
          token,
          sessionId,
          approve ? approveCommand(actionId) : rejectCommand(actionId),
          opts,
        ),
      );
      if (!outcome.ran) return;
      setDecidedActionIds((prev) => new Set(prev).add(actionId));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), t("companion.decisionFailed"));
    }
  };

  const doKill = async () => {
    if (!token || !sessionId) return;
    setKillBusy(true);
    try {
      const outcome = await withOfflineFallback((opts) =>
        api.sendRelayCommand(token, sessionId, killCommand(), opts),
      );
      if (!outcome.ran) {
        setKillBusy(false);
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setKillBusy(false);
    }
  };

  const confirmKill = () => {
    Alert.alert(t("companion.killTitle"), t("companion.killBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("companion.kill"), style: "destructive", onPress: doKill },
    ]);
  };

  // Daemon chat session (plan 1.4) reached on its raw feed — offer the chat view.
  const isDaemonChat = isDaemonChatSession({ label: params.label });
  const openAsChat = () => {
    if (!sessionId) return;
    const q = new URLSearchParams();
    q.set("surface", params.surface ?? "cli");
    if (params.label) q.set("label", params.label);
    if (params.cwd) q.set("cwd", params.cwd);
    q.set("status", ended ? "ended" : liveStatus);
    router.push(`/companion/chat/${sessionId}?${q.toString()}` as never);
  };

  const headerTitle =
    params.label || (params.surface === "cli" ? t("companion.surfaceCli") : t("companion.surfaceDesktop"));

  if (!sessionId) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
        <MeshBackground />
        <BackHeader title={t("companion.title")} />
        <EmptyState icon="bolt" title={t("companion.noEvents")} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.voidBase }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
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
              {isLive ? <StatusDot status="running" size={6} ping /> : null}
              <Text
                numberOfLines={1}
                style={{ fontFamily: "Inter_400Regular", fontSize: 10.5, color: colors.textFaint }}
              >
                {params.cwd || t(`companion.status.${liveStatus}`)}
              </Text>
            </View>
          </View>
        }
        trailing={
          <Pressable
            cssInterop={false}
            onPress={confirmKill}
            disabled={killBusy || !isLive || !approvalsOnPhone}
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

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: isLive ? 16 : 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {!loadedOnce ? (
          <>
            <Skeleton height={60} radius={radii.md} style={{ marginBottom: 10 }} />
            <Skeleton height={120} radius={radii.md} />
          </>
        ) : events.length === 0 ? (
          <View style={{ marginTop: 24 }}>
            <EmptyState icon="bolt" title={t("companion.noEvents")} />
          </View>
        ) : (
          events.map((e) => (
            <EventRow
              key={e.seq}
              event={e}
              approvalsEnabled={approvalsOnPhone}
              decidedActionIds={decidedActionIds}
              onDecide={decide}
            />
          ))
        )}
      </ScrollView>

      {isLive && approvalsOnPhone ? (
        <CompanionSteerComposer
          value={steer}
          onChange={setSteer}
          onSend={sendSteer}
          busy={steerBusy}
          feedback={steerMsg}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}
