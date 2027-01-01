import { BrandMascot } from "../../../components/BrandMascot";
import { COMPANY_MASCOT } from "../../../lib/brandMotion";
import { useTheme } from "../../../lib/useTheme";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useNavigation, useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../../lib/store";
import { api, ApiError, type SessionEvent } from "../../../lib/api";
import {
  mergeSessionEvents,
  nextPollAfter,
  sanitizeSessionEvents,
  shouldStopPolling,
  RELAY_RECEIPTS,
  steerCommand,
  companionScopeKey,
  stopsOnTheWay,
  type PanelSnapshotAgent,
} from "../../../lib/companion";
import {
  PANEL_INCLUDE,
  agentCommandKey,
  agentStatusMark,
  groupAgentsByRole,
  agentToggle,
  companyCommandText,
  formatTokenCount,
  latestPanelSnapshot,
  routineCommandKey,
  routineOutcomeKey,
  routinesForDisplay,
  type CompanyAction,
  type StatusMarkTone,
} from "../../../lib/companyPanel";
import { acceptedStops, buildDaemonChatView, canSendChat, chatCommandId, pressedAgain, withoutSending, withoutUnsent, type LocalChatEntry } from "../../../lib/relayChat";
import { getSent, hydrateSent, isSentHydrated, subscribeSent, updateSent } from "../../../lib/relayChatStorage";
import { withOfflineFallback } from "../../../lib/offlineFallback";
import { useFocusPoll } from "../../../lib/useFocusPoll";
import { timeAgo, timeUntil } from "../../../lib/timeAgo";
import { useT, errorMessage } from "../../../lib/i18n";
import { SEALED_COMPANION, sealedSessions } from "../../../lib/sealedCompanion";
import { secureStorage } from "../../../lib/secureStorage";
import { BackHeader } from "../../../components/BackHeader";
import { Skeleton } from "../../../components/Skeleton";

/**
 * Company panel from the relay ("Şirket /
 * Company"). Shows the LATEST `panel-snapshot` the user's daemon posted to
 * its "Braavo chat" relay session: org tree, each agent's model / effort /
 * status, routines, month tokens. Quick actions send the daemon's existing
 * text commands as `steer`; the answer arrives as a normal chat turn, so
 * after sending we go to the chat. Logic lives in lib/companyPanel.ts.
 */

const POLL_MS = 3000;

function Pill({ label, onPress, disabled, tone }: { label: string; onPress: () => void; disabled?: boolean; tone?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={{
        paddingVertical: 7,
        paddingHorizontal: 12,
        borderRadius: 999,
        backgroundColor: colors.surface,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12, color: tone ?? colors.textPrimary }}>{label}</Text>
    </Pressable>
  );
}

function SectionTitle({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={{ fontFamily: "Inter_600SemiBold", fontSize: 14.5, color: colors.textPrimary, marginTop: 22, marginBottom: 6 }}
    >
      {children}
    </Text>
  );
}

export default function CompanyPanelRoute() {
  const { id } = useLocalSearchParams();
  const generation = useAppStore(s => s.sessionGeneration);
  return <CompanyPanelScreen key={JSON.stringify([generation, id])} />;
}

function CompanyPanelScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; label?: string; from?: string }>();
  const sessionId = typeof params.id === "string" && /^[a-zA-Z0-9_-]+$/.test(params.id) ? params.id : "";
  const navigation = useNavigation();
  const [owner] = useState(getAuthSessionSnapshot);
  const token = useAppStore((s) => s.token);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [ended, setEnded] = useState(false);
  const [pollFailures, setPollFailures] = useState(0);
  const [local, setLocal] = useState<LocalChatEntry[]>(() => (sessionId ? getSent(sessionId) : []));
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [, redraw] = useState(0);
  useEffect(() => stopsOnTheWay.watch(() => redraw(n => n + 1)), []);
  const stopKey = companionScopeKey(owner, sessionId);
  const afterRef = useRef(0);
  const pollingRef = useRef(false);
  const sendingRef = useRef(false);
  const [hydrated, setHydrated] = useState(() => isSentHydrated(sessionId));
  const [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const revision = useRef(0);
  const mounted = useRef(false);
  const closed = useRef(false);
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

  useEffect(() => {
    if (!sessionId) return;
    const off = subscribeSent((id) => {
      if (id === sessionId) {
        setLocal(getSent(sessionId));
        setHydrated(isSentHydrated(sessionId));
      }
    });
    void hydrateSent(sessionId);
    return off;
  }, [sessionId]);

  const poll = useCallback(async (signal?: AbortSignal) => {
    if (!token || !sessionId || denied || ended || pollingRef.current || !current() || signal?.aborted) return;
    const start = revision.current;
    const valid = () => current() && revision.current === start && !signal?.aborted;
    pollingRef.current = true;
    try {
      // Nothing is shown or sent here before this: controls wait for the first good poll.
      if (SEALED_COMPANION && await sealedSessions(secureStorage, { tenantId: owner.tenantId!, userId: owner.userId! }).has(sessionId)) {
        if (valid()) router.replace(`/companion/${sessionId}` as never);
        return;
      }
      if (!valid()) return;
      const result = await api.pollRelayEvents(token, sessionId, afterRef.current, { include: PANEL_INCLUDE, signal });
      if (!valid()) return;
      if (!Array.isArray(result.events) || !Number.isSafeInteger(result.lastSeq) ||
          result.lastSeq < afterRef.current || typeof result.ended !== "boolean") throw new Error();
      const known = sanitizeSessionEvents(result.events);
      // Never let an ambiguous page advance past a panel replacement.
      const seen = new Set<number>();
      for (const event of result.events) {
        if (!Number.isSafeInteger(event?.seq) || event.seq <= afterRef.current ||
            event.seq > result.lastSeq || seen.has(event.seq) || event.sessionId !== sessionId ||
            (event.type === "panel-snapshot" && !known.includes(event))) throw new Error();
        seen.add(event.seq);
      }
      afterRef.current = nextPollAfter(afterRef.current, result);
      if (known.length > 0) setEvents(prev => mergeSessionEvents(prev, known));
      if (shouldStopPolling(result)) setEnded(true);
      if (result.ended || known.some(e => e.type === "status" && e.state === "ended")) closed.current = true;
      // Invalidate old controls before the replacement panel is rendered.
      if (known.some(e => e.type !== "audit")) revision.current++;
      setConfirmed(closed.current ? null : revision.current);
      setLoadedOnce(true);
      setPollFailures(0);
    } catch (error) {
      if (!valid()) return;
      retire();
      setPollFailures(n => n + 1);
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        setDenied(true);
        setEvents([]);
      }
      throw error;
    } finally {
      pollingRef.current = false;
    }
  }, [token, sessionId, denied, ended, current, retire, owner, router]);

  useFocusPoll(poll, { intervalMs: POLL_MS, enabled: Boolean(sessionId) && !ended && !denied });

  const snapshot = useMemo(() => latestPanelSnapshot(events), [events]);
  const view = useMemo(() => buildDaemonChatView(events, local, { ended }), [events, local, ended]);
  const groups = useMemo(() => (snapshot ? groupAgentsByRole(snapshot.agents) : []), [snapshot]);
  const routines = useMemo(() => (snapshot ? routinesForDisplay(snapshot) : []), [snapshot]);

  const toneColor = (tone: StatusMarkTone) =>
    tone === "working" ? colors.dotWorking : tone === "approval" ? colors.dotApproval : tone === "error" ? colors.dotError : colors.dotDone;
  const toneText = (tone: StatusMarkTone) =>
    tone === "working" ? colors.working : tone === "approval" ? colors.approval : tone === "error" ? colors.errorTone : colors.text3;

  const goToChat = () => {
    if (params.from === "chat" && router.canGoBack()) {
      router.back();
      return;
    }
    const q = new URLSearchParams();
    q.set("surface", "cli");
    if (params.label) q.set("label", params.label);
    router.replace(`/companion/chat/${sessionId}?${q.toString()}` as never);
  };

  const runAction = async (action: CompanyAction) => {
    const valid = () => current() && confirmed !== null && confirmed === revision.current && !closed.current &&
      !stopsOnTheWay.has(stopKey);
    if (!token || !sessionId || !snapshot || sendingRef.current || !hydrated || !valid() ||
        getSent(sessionId).at(-1)?.id !== local.at(-1)?.id) return;
    const text = companyCommandText(action);
    if (!text) return;
    if (!canSendChat(view, ended, Date.now())) {
      setNotice(t("relayPanel.actionBusy"));
      return;
    }
    // Apple 5.1.2(i): same consent gate as every relay chat send.
    if (aiConsentAt === null || useAppStore.getState().aiConsentAt === null) {
      setConsentSheetVisible(true);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setNotice(null);
    const at = Date.now();
    const ids = RELAY_RECEIPTS ? chatCommandId(text, getSent(sessionId), acceptedStops.get(stopKey)?.at, pressedAgain(getSent(sessionId), at)) : null; // its receipt is shown in the chat
    const replaced = ids?.replaces ? getSent(sessionId).find(e => e.id === ids.replaces) : undefined;
    const entry: LocalChatEntry = {
      id: `u${at}`,
      text,
      kind: "company",
      afterSeq: Math.max(afterRef.current, view.lastSeq),
      at,
      ...(ids ? { commandId: ids.commandId, sending: true } : {}),
    };
    updateSent(sessionId, (prev) => [...(ids?.replaces ? prev.filter(e => e.id !== ids.replaces) : prev), entry]);
    Haptics.selectionAsync();
    try {
      const canSend = () => valid() && useAppStore.getState().aiConsentAt !== null &&
        isSentHydrated(sessionId) && getSent(sessionId).at(-1)?.id === entry.id;
      const outcome = await withOfflineFallback((opts) => {
        if (!canSend()) throw new Error();
        return api.sendRelayCommand(token, sessionId, ids ? { ...steerCommand(text), commandId: ids.commandId } : steerCommand(text), { ...opts, canReplayAfterRefresh: canSend });
      });
      if (!isAuthSessionCurrent(owner)) return;
      if (!outcome.ran) {
        updateSent(sessionId, (prev) => withoutUnsent(prev, entry.id, replaced));
        return;
      }
      if (outcome.result?.success !== true) throw new ApiError(0, "Missing command acknowledgement");
      if (outcome.result.duplicate && current()) setNotice(t("companion.receipt.duplicate")); // not started a second time
      else if (canSend()) goToChat();
    } catch (e) {
      if (!isAuthSessionCurrent(owner)) return;
      // May have arrived, now or with its first sending. An answer of the computer is the truth, not the lost server answer.
      // A full queue took nothing, so that sending is known not to have arrived.
      const full = e instanceof ApiError && e.code === "RELAY_QUEUE_FULL";
      const unconfirmed = replaced !== undefined || (!full && e instanceof ApiError && (e.status === 0 || e.status >= 500));
      updateSent(sessionId, (prev) => prev.map((x) => (x.id === entry.id && !x.receipt ? { ...x, failed: true, unconfirmed } : x)));
      if (mounted.current && e instanceof ApiError && [403, 404].includes(e.status)) {
        retire();
        setDenied(true);
        setEvents([]);
      }
      if (!current()) return;
      setNotice(unconfirmed && !full
        ? t("companion.commandUnknown") : errorMessage(e, t("relayPanel.actionFailed")));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      if (ids && isAuthSessionCurrent(owner)) updateSent(sessionId, prev => withoutSending(prev, entry.id));
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (!sessionId || denied) return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader title={t("relayPanel.title")} />
      <Text accessibilityRole="alert" style={{ color: colors.danger, padding: 18 }}>{t("common.linkFailed")}</Text>
    </View>
  );

  const actionsDisabled = sending || stopsOnTheWay.has(stopKey) || ended || !snapshot || !hydrated || confirmed === null;

  const agentRow = (agent: PanelSnapshotAgent) => {
    const mark = agentStatusMark(agent.status);
    const tone = toneText(mark.tone);
    const toggle = agentToggle(agent.status);
    const key = agentCommandKey(agent, snapshot?.agents ?? []);
    const meta = [agent.effort ? t("relayPanel.effort", { effort: t(`relayPanel.effortLevel.${agent.effort}`) }) : null, t("relayPanel.runs", { count: agent.runsThisMonth })]
      .filter(Boolean)
      .join(" · ");
    return (
      <View
        key={agent.id}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 10,
          paddingVertical: 12,
          paddingHorizontal: 14,
          minHeight: 52,
        }}
      >
        <Text accessible={false} style={{ marginTop: 1, fontSize: 14, color: toneColor(mark.tone), width: 16 }}>
          {mark.glyph}
        </Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary }}>{agent.name}</Text>
            <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12, color: tone }}>
              {t(`relayPanel.status.${agent.status}`)}
            </Text>
          </View>
          <Text
            style={{
              fontFamily: "Inter_400Regular",
              fontSize: 12,
              color: agent.model ? colors.text2 : colors.approval,
              marginTop: 2,
            }}
          >
            {agent.model ?? t("relayPanel.setupNeeded")}
          </Text>
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11.5, color: colors.textFaint, marginTop: 2 }}>{meta}</Text>
        </View>
        <Pill
          label={toggle === "pause" ? t("relayPanel.actionPause") : t("relayPanel.actionResume")}
          disabled={actionsDisabled}
          onPress={() => void runAction({ kind: toggle, agent: key })}
        />
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader
        title={
          <View>
            <Text
              numberOfLines={1}
              style={{ fontFamily: "SpaceGrotesk_700Bold", fontWeight: "700", fontSize: 18, color: colors.textPrimary, letterSpacing: 0 }}
            >
              {snapshot?.company.name ?? t("relayPanel.title")}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "Inter_400Regular",
                fontSize: 10.5,
                color: pollFailures > 0 ? colors.warning : colors.textFaint,
                marginTop: 2,
              }}
            >
              {ended
                ? t("companion.status.ended")
                : pollFailures > 0
                  ? t("relayChat.reconnecting")
                  : snapshot
                    ? `${t("relayPanel.title")} · ${t("relayPanel.updated", { ago: timeAgo(snapshot.ts) })}`
                    : t("relayPanel.title")}
            </Text>
          </View>
        }
      />

      <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 4, paddingBottom: 40 }}>
        {!loadedOnce ? (
          <View style={{ gap: 12, paddingTop: 8 }}>
            <Skeleton height={56} radius={12} />
            <Skeleton height={140} radius={12} />
          </View>
        ) : !snapshot ? (
          <View style={{ gap: 10, paddingTop: 8 }}>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textMuted, lineHeight: 21 }}>
              {t("relayPanel.waiting")}
            </Text>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textFaint, lineHeight: 19 }}>
              {t("relayPanel.noCompany")}
            </Text>
          </View>
        ) : (
          <>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
              {`${t("relayPanel.month")}: ${t("relayPanel.tokens", {
                input: formatTokenCount(snapshot.month.inputTokens),
                output: formatTokenCount(snapshot.month.outputTokens),
              })}`}
            </Text>

            <SectionTitle>{t("relayPanel.actions")}</SectionTitle>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Pill label={t("relayPanel.actionCompany")} disabled={actionsDisabled} onPress={() => void runAction({ kind: "company" })} />
              <Pill label={t("relayPanel.actionFindings")} disabled={actionsDisabled} onPress={() => void runAction({ kind: "findings" })} />
            </View>
            {notice ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: colors.danger, marginTop: 8, lineHeight: 17 }}
              >
                {notice}
              </Text>
            ) : null}

            {COMPANY_MASCOT && groups.length > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ flex: 1 }}><SectionTitle>{t("relayPanel.org")}</SectionTitle></View>
                <BrandMascot state="idle" size={32} />
              </View>
            ) : (
              <SectionTitle>{t("relayPanel.org")}</SectionTitle>
            )}
            {groups.map((group) => (
              <View key={group.role || "none"} style={{ marginTop: 10 }}>
                <Text
                  accessibilityRole="header"
                  style={{ fontFamily: "Inter_600SemiBold", fontSize: 13, color: colors.text3, paddingHorizontal: 4, paddingBottom: 6 }}
                >
                  {group.role || t("relayPanel.noRole")}
                </Text>
                <View style={{ borderRadius: 14, backgroundColor: colors.surface, overflow: "hidden" }}>
                  {group.agents.map((agent) => agentRow(agent))}
                </View>
              </View>
            ))}

            <SectionTitle>{t("relayPanel.routines")}</SectionTitle>
            {routines.length === 0 ? (
              <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textFaint }}>{t("relayPanel.noRoutines")}</Text>
            ) : (
              routines.map((r, i) => {
                const until = r.nextFireAt ? timeUntil(r.nextFireAt) : null;
                const next = r.nextFireAt
                  ? until
                    ? t("relayPanel.nextRun", { when: until })
                    : t("relayPanel.overdue")
                  : t("relayPanel.notScheduled");
                const outcomeKey = r.lastOutcome ? routineOutcomeKey(r.lastOutcome) : null;
                const last = r.lastOutcome ? t("relayPanel.lastOutcome", { outcome: outcomeKey ? t(outcomeKey) : r.lastOutcome }) : t("relayPanel.neverRan");
                return (
                  <View
                    key={r.id ?? `${r.name}-${i}`}
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 10,
                      paddingVertical: 12,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary }}>{r.name}</Text>
                      {r.agentName ? (
                        <Text numberOfLines={1} style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                          {r.agentName}
                        </Text>
                      ) : null}
                      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11.5, color: colors.textFaint, marginTop: 2 }}>
                        {`${next} · ${last}`}
                      </Text>
                    </View>
                    <Pill
                      label={t("relayPanel.actionRun")}
                      disabled={actionsDisabled}
                      onPress={() => void runAction({ kind: "run", routine: routineCommandKey(r) })}
                    />
                  </View>
                );
              })
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
