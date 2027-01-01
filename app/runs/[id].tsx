import { runSpend } from "../../lib/runSpend";
import { RunChat } from "../../components/RunChat";
import { observedSources, RUN_COST_ATTRIBUTION } from "../../lib/costSources";
import type { ThemeColors } from "../../lib/palette";
import { announceCommand } from "../../lib/announceCommand";
import { useTheme } from "../../lib/useTheme";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { type ComponentRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { getTabDecisions, getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useKeptText } from "../../lib/useKeptText";
import { besideFigure, figureSize } from "../../lib/tileRow";
import { computerLocation } from "../../lib/computerLocation";
import { computerTargetEnabled } from "../../lib/computerTarget";
import { CodeTaskMachineLine } from "../../components/CodeTaskMachineLine";
import { RunCostApproval } from "../../components/RunCostApproval";
import { saidHandoff, saidRunError, saidStepNote } from "../../lib/refusal";
import { RunHostLine } from "../../components/RunHostLine";
import { RunExecutorLine } from "../../components/RunExecutorLine";
import { RefusalText } from "../../components/RefusalText";
import { SpendStopNotice } from "../../components/SpendStopNotice";
import { RunReceipts } from "../../components/RunReceipts";
import { receiptsSettling } from "../../lib/receiptCoverage";
import { OrderedReviewsNotice } from "../../components/OrderedReviews";
import { api, RUN_LOCATION, ApiError, OfflineBlockedError, type RunDetail, type RunStepDetail, type RunExplanation } from "../../lib/api";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { ANSWER_MAX_CHARS, checkAnswer, decideFailureKind, refusalKey } from "../../lib/decisionQueue";
import { wholeQuestion } from "../../lib/inboxModel";
import { heldStop, rereadStop } from "../../lib/signedStop";
import { noteRunStatus, onStopOutcome, stopOutcome } from "../../lib/stopOutcome";
import { useApprovalPhone } from "../../components/ApprovalPhone";
import { useApprovalDecision } from "../../lib/useApprovalDecision";
import { radii } from "../../lib/theme";
import { formatDate, useT, errorMessage } from "../../lib/i18n";
import { goneKey, waitingDate, waitingLines } from "../../lib/approvalOpen";
import { mdToText } from "../../lib/markdown";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { ReportOutputRow } from "../../components/ReportOutput";
import { SavePlaybookSection } from "../../components/SavePlaybookSection";
import { RunMemoryAsk, RunMemoryHint } from "../../components/RunMemoryAsk";
import KeptMedia from "../../components/KeptMedia";
import { MEMORY_ASK } from "../../lib/memoryAsk";
import { ExactText, ExactLine, around } from "../../components/ExactText";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusDot } from "../../components/StatusDot";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { BrandMascot } from "../../components/BrandMascot";
import { runMotion } from "../../lib/brandMotion";
import { isLiveRunStatus, isStoppableRunStatus, milestoneWait, runStatusLabelKey } from "../../lib/runStatus";
import { currency } from "../../lib/format";
import { LTR_TEXT } from "../../lib/bidi";
import { jobName } from "../../lib/outsideAsk";

// RN has no EventSource; poll while the run is live (web uses SSE). The live and
// stoppable sets and the status label live in lib/runStatus (BRA-115 contract).

// ─── Step node colours ────────────────────────────────────────────────────────
function nodeColor(status: string, colors: ThemeColors): string {
  const s = (status ?? "").toUpperCase();
  if (s === "RUNNING") return colors.dotWorking;
  if (s === "COMPLETED" || s === "OK" || s === "DONE") return colors.dotDone;
  if (s === "FAILED" || s === "ERROR") return colors.dotError;
  return colors.queued;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

/** Left-rail dot + gradient connector for a step node in the stream. */
function NodeRail({
  status,
  isLast,
}: {
  status: string;
  isLast: boolean;
}) {
  const { colors } = useTheme();
  const col = nodeColor(status, colors);
  const isRunning = (status ?? "").toUpperCase() === "RUNNING";
  return (
    <View style={{ width: 22, alignItems: "center" }}>
      {/* Node dot */}
      <View
        style={{
          width: 13,
          height: 13,
          borderRadius: 999,
          backgroundColor: colors.surface,
          borderWidth: 2,
          borderColor: col,
          marginTop: 14,
          shadowColor: col,
          shadowOpacity: 0,
          shadowRadius: 0,
          shadowOffset: { width: 0, height: 0 },
          elevation: 0,
          flexShrink: 0,
        }}
      />
      {/* Gradient connector line */}
      {!isLast && (
        <LinearGradient
          colors={[col, colors.selected]}
          style={{ flex: 1, width: 2, marginTop: 3 }}
        />
      )}
    </View>
  );
}

/** Tool-call chip — mono style from the mock. */
function ToolChip({ toolName }: { toolName: string }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: 8,
        paddingVertical: 7,
        paddingHorizontal: 9,
        alignSelf: "flex-start",
        marginTop: 4,
        marginRight: 6,
      }}
    >
      <Text
        style={{
          fontFamily: "Inter_400Regular",
          fontSize: 10.5,
          color: colors.textSecondary,
          ...LTR_TEXT,
        }}
      >
        {toolName}
      </Text>
    </View>
  );
}

/** Single step node card (steel card + left rail). */
function StepNode({
  step,
  isLast,
}: {
  step: RunStepDetail;
  isLast: boolean;
}) {
  const { colors } = useTheme();
  const t = useT();
  const statusUp = (step.status ?? "").toUpperCase();
  const isRunning = statusUp === "RUNNING";
  const who = t("runDetail.stepLabel", { n: step.stepIndex + 1 });

  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <NodeRail status={step.status} isLast={isLast} />

      <View style={{ flex: 1, paddingBottom: 12 }}>
        <GlassCard
          tint={colors.surface}
                    padding={12}
        >
          {/* Who — arc-bright mono */}
          <Text
            style={{
              fontFamily: "Inter_400Regular",
              fontSize: 10.5,
              color: colors.text3,
              marginBottom: 2,
            }}
          >
            {who} · {step.name}
          </Text>

          {/* Reasoning text */}
          {step.reasoning ? (
            <RefusalText
              {...(saidStepNote(step) ?? { said: mdToText(step.reasoning), detail: null })}
              style={{
                fontSize: 13,
                color: colors.textPrimary,
                fontFamily: "Inter_400Regular",
                lineHeight: 19,
                marginTop: 5,
              }}
            />
          ) : null}

          {/* Tool-call chips */}
          {(step.toolCalls ?? []).length > 0 ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                marginTop: 6,
              }}
            >
              {(step.toolCalls ?? []).map((tc) => (
                <ToolChip key={tc.id} toolName={tc.toolName} />
              ))}
            </View>
          ) : null}
        </GlassCard>
      </View>
    </View>
  );
}

/** Steer composer — sticky bottom bar mirroring .msteer from the mock. */
function SteerComposer({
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
        backgroundColor: colors.background,
      }}
    >
      {feedback ? (
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 11,
            color: feedback === t("runDetail.steerSent") ? colors.success : colors.danger,
            marginBottom: 6,
            paddingHorizontal: 4,
          }}
        >
          {feedback}
        </Text>
      ) : null}

      {/* Composer pill */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: colors.surface,
          borderRadius: 16,
          paddingHorizontal: 14,
          paddingVertical: 9,
          shadowColor: "#000",
          shadowOpacity: 0.06,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
          elevation: 1,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={t("runDetail.steerPlaceholder")}
          accessibilityLabel={t("runDetail.steerPlaceholder")}
          placeholderTextColor={colors.textFaint}
          style={{
            flex: 1,
            color: colors.textPrimary,
            fontFamily: "Inter_400Regular",
            fontSize: 13.5,
            paddingVertical: 0,
          }}
          multiline={false}
          returnKeyType="send"
          onSubmitEditing={onSend}
        />

        {/* Arc ↑ send button */}
        <Pressable
          cssInterop={false}
          onPress={onSend}
          disabled={busy || !value.trim()}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy || !value.trim(), busy }}
          style={({ pressed }) => ({
            minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center",
            opacity: !value.trim() || busy ? 0.4 : pressed ? 0.8 : 1,
            transform: [{ scale: pressed ? 0.95 : 1 }],
          })}
          accessibilityLabel={t("runDetail.sendSteering")}
        >
          <LinearGradient
            colors={[colors.buttonPrimary, colors.buttonPrimary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              width: 38,
              height: 38,
              borderRadius: 11,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: colors.onPrimary,
                fontSize: 15,
                lineHeight: 18,
                fontFamily: "Inter_600SemiBold",
              }}
            >
              ↑
            </Text>
          </LinearGradient>
        </Pressable>
      </View>
    </View>
  );
}

// ─── Burn meter (D3) ──────────────────────────────────────────────────────────
function fmtSpendUsd(n: number): string {
  return currency(n, Math.abs(n) < 1 ? 4 : 2);
}

/** Live spend on a run. With a real budget, shows a thin bar
 *  (arc under · ember nearing · molten over). No budget → live figure only.
 *  Honest by construction: never invents a budget. */
function BurnMeterCard({
  costUsd,
  budgetUsd,
  live,
  t,
}: {
  costUsd: number;
  budgetUsd: number | null;
  live: boolean;
  t: (k: string, v?: Record<string, string | number>) => string;
}) {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const spent = fmtSpendUsd(costUsd);
  const budget = t("cost.budget", { amount: fmtSpendUsd(budgetUsd ?? 0) });
  const room = width - 62; // the page, the card and its frame, both sides
  const hasBudget = Number.isFinite(costUsd) && budgetUsd != null && Number.isFinite(budgetUsd) && budgetUsd > 0;
  const ratio = hasBudget ? costUsd / (budgetUsd as number) : 0;
  const pct = Math.max(0, Math.min(ratio * 100, 100));
  const fillColor = ratio >= 1 ? colors.danger : ratio >= 0.75 ? colors.dotWorking : colors.dotDone;
  const statusLabel = !hasBudget
    ? null
    : ratio >= 1
    ? t("cost.statusOver")
    : ratio >= 0.75
    ? t("cost.statusNear")
    : t("cost.statusUnder");

  return (
    <GlassCard
      tint={colors.surface}
      borderColor={colors.glassBorder}
      style={{ marginBottom: 12 }}
      padding={14}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: hasBudget ? 10 : 6 }}>
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 10.5,
            color: colors.textFaint,
            textTransform: "uppercase",
            letterSpacing: 0,
          }}
        >
          {t("cost.spendTitle")}
        </Text>
        {live ? <StatusDot status="running" size={6} ping /> : null}
      </View>

      <View
        testID="spend-line"
        style={!hasBudget || besideFigure(spent, 20, budget, 11, room, fontScale)
          ? { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }
          : { alignItems: "flex-start", gap: 4 }}
      >
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: figureSize(spent, 20, room, fontScale),
            color: hasBudget ? fillColor : colors.textPrimary,
          }}
        >
          {spent}
        </Text>
        {hasBudget ? (
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11, color: colors.textFaint }}>
            {budget}
          </Text>
        ) : null}
      </View>

      {hasBudget ? (
        <View
          style={{
            height: 8,
            borderRadius: 5,
            backgroundColor: colors.surface,
            overflow: "hidden",
            marginTop: 8,
          }}
        >
          <View style={{ height: "100%", width: `${pct}%`, backgroundColor: fillColor, borderRadius: 5 }} />
        </View>
      ) : null}

      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
        {statusLabel ? (
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 10.5, color: fillColor }}>{statusLabel}</Text>
        ) : (
          <View />
        )}
      </View>
    </GlassCard>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

// Never reuse a run, input draft or pending confirmation across account or route changes.
export default function RunDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const generation = useAppStore((s) => s.sessionGeneration);
  const tenant = useAppStore((s) => s.tenantId);
  const scope = JSON.stringify([generation, tenant, id]);
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  return <RunDetailScreen key={scope} id={id} scope={scope} currentScope={currentScope} />;
}

function RunDetailScreen({ id, scope, currentScope }: { id: string; scope: string; currentScope: { current: string } }) {
  const { colors } = useTheme();
  const t = useT();
  const navigation = useNavigation();
  const decisions = getTabDecisions();
  const mounted = useRef(true);
  const blurRevision = useRef(0);
  const [answerVisit, setAnswerVisit] = useState(0);
  const accessRevision = useRef(0);
  const [accessAtRender, setAccessAtRender] = useState(0);
  const current = () => mounted.current && currentScope.current === scope && accessRevision.current === accessAtRender;
  const token = useAppStore((s) => s.token);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const [run, setRun] = useState<RunDetail | null>(null);
  const readSpend = useRef(runSpend(id));
  const [settled, setSettled] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [guidance, setGuidance] = useState({ text: "" });
  const steer = guidance.text;
  const latestGuidance = useRef(guidance);
  const steerInFlight = useRef(false);
  const [steerBusy, setSteerBusy] = useState(false);
  const [steerMsg, setSteerMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; text: string; cancelled?: boolean } | null>(null);
  const latestAnswer = useRef(draft);
  const [busyInput, setBusyInput] = useState<string | null>(null);
  const [, refreshAnswers] = useState(0);
  // AI failure explanation (D2)
  const [explain, setExplain] = useState<RunExplanation | null>(null);
  const [explainBusy, setExplainBusy] = useState(false);
  const [explainErr, setExplainErr] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stopBusy, setStopBusy] = useState(false);
  const phone = useApprovalPhone();
  // Kept outside the screen, so leaving it does not lose the line (AJS-08).
  const [, refreshStopRecord] = useState(0);
  const stopRecord = stopOutcome(getAuthSessionSnapshot(), id);
  const loadInFlight = useRef(false);
  const stopInFlight = useRef(false);
  const stopRevision = useRef(0);
  const settleReads = useRef(0);
  const [computerUntil, setComputerUntil] = useState(0);
  const computerExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [observedUntil, setObservedUntil] = useState(0);
  const observationVisit = useRef(0);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // MOB-06 b: freshness of the host line and the spend-stop notice, independent of RUN_LOCATION / RUN_COST_ATTRIBUTION.
  const [statusUntil, setStatusUntil] = useState(0);
  const statusExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // KOD-02 b2: "Your computer" on the host line lasts only as long as the assignment's own ttlMs (from the read's start).
  const [hostComputerUntil, setHostComputerUntil] = useState(0);
  const hostComputerExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const invalidateObservations = useCallback(() => {
    observationVisit.current++;
    clearTimeout(expiry.current);
    clearTimeout(computerExpiry.current);
    clearTimeout(statusExpiry.current);
    clearTimeout(hostComputerExpiry.current);
    setComputerUntil(0);
    setObservedUntil(0);
    setStatusUntil(0);
    setHostComputerUntil(0);
  }, []);
  const currentRun = useRef<RunDetail | null>(null);
  const page = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [memoryAskAt, setMemoryAskAt] = useState<number | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    const background = (RUN_LOCATION || RUN_COST_ATTRIBUTION) ? AppState.addEventListener("change", state => {
      if (state !== "active") invalidateObservations();
    }) : null;
    const statusBackground = AppState.addEventListener("change", state => {
      if (state !== "active") invalidateObservations();
      else rereadStop(id);
    });
    const stopRecords = onStopOutcome(() => refreshStopRecord(value => value + 1));
    const refocused = navigation.addListener("focus", () => rereadStop(id));
    rereadStop(id);
    const unsubscribe = navigation.addListener("blur", () => {
      invalidateObservations();
      setAnswerVisit(++blurRevision.current);
    });
    const stopListening = decisions.subscribe(approvalId => {
      if (!currentRun.current?.approvals?.some(a => a.id === approvalId)) return;
      if (latestAnswer.current?.id === approvalId) latestAnswer.current = null;
      setDraft(d => d?.id === approvalId ? null : d);
      refreshAnswers(value => value + 1);
    });
    return () => { mounted.current = false; clearTimeout(expiry.current); clearTimeout(computerExpiry.current); clearTimeout(statusExpiry.current); clearTimeout(hostComputerExpiry.current); background?.remove(); statusBackground.remove(); stopRecords(); refocused(); unsubscribe(); stopListening(); };
  }, [id, navigation, decisions, invalidateObservations]);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token || !id || loadInFlight.current) return;
    loadInFlight.current = true;
    const visit = observationVisit.current;
    const started = Date.now();
    const observing = (RUN_LOCATION || RUN_COST_ATTRIBUTION) && navigation.isFocused() && AppState.currentState === "active";
    const owner = getAuthSessionSnapshot();
    const revision = stopRevision.current;
    const valid = () => revision === stopRevision.current && isAuthSessionCurrent(owner) && !signal?.aborted;
    try {
      const r = await api.getRun(token, id, { signal });
      // A read started before a successful stop cannot restore live controls.
      if (!valid()) return;
      // An old Stop outcome does not stand under a run that works again.
      if (r.id === id) noteRunStatus(owner, id, r.status, started);
      const now = Date.now();
      // Charge network time against the server lease, including slow responses.
      const until = started + 60_000;
      // MOB-06 b: decided before the flagged block below, which retires observations when its flags are off.
      const statusLease = mounted.current && navigation.isFocused() && AppState.currentState === "active" &&
        visit === observationVisit.current && r.id === id && now >= started && now < until;
      if (observing && mounted.current && navigation.isFocused() && AppState.currentState === "active" &&
          visit === observationVisit.current && r.id === id && now >= started && now < until) {
        clearTimeout(expiry.current);
        clearTimeout(computerExpiry.current);
        const deadline = started + (RUN_LOCATION ? computerLocation(r)?.ttlMs ?? 0 : 0);
        setComputerUntil(deadline > now ? deadline : 0);
        if (deadline > now) computerExpiry.current = setTimeout(() => setComputerUntil(0), deadline - now);
        setObservedUntil(until);
        expiry.current = setTimeout(() => setObservedUntil(0), until - now);
      } else invalidateObservations();
      // MOB-06 b: the same 60 s lease and the same focus/foreground/visit rules, without the two observation flags.
      clearTimeout(statusExpiry.current);
      if (statusLease) {
        setStatusUntil(until);
        statusExpiry.current = setTimeout(() => setStatusUntil(0), until - now);
      } else setStatusUntil(0);
      // KOD-02 b2: the computer reading of the host line ends at started + ttlMs, with or without RUN_LOCATION.
      clearTimeout(hostComputerExpiry.current);
      const hostDeadline = statusLease ? started + (computerLocation(r)?.ttlMs ?? 0) : 0;
      setHostComputerUntil(hostDeadline > now ? hostDeadline : 0);
      if (hostDeadline > now) hostComputerExpiry.current = setTimeout(() => setHostComputerUntil(0), hostDeadline - now);
      currentRun.current = r;
      setSettled(readSpend.current(r));
      setRun(r);
      setLoadError(null);
    } catch (e) {
      if (!valid()) return;
      invalidateObservations();
      setSettled(null);
      // Keep progress on transient outages. A lost resource or final auth failure
      // retires pending prompts even if a retry later returns the same question.
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        accessRevision.current++;
        setAccessAtRender(accessRevision.current);
        currentRun.current = null;
        setRun(null);
        latestAnswer.current = null;
        setDraft(null);
        setBusyInput(null);
        setStopBusy(false);
        steerInFlight.current = false;
        setSteerBusy(false);
        latestGuidance.current = { text: "" };
        setGuidance(latestGuidance.current);
        setSteerMsg(null);
      }
      setLoadError(e instanceof ApiError && e.status === 404 ? t("runDetail.notFound") : errorMessage(e));
    } finally {
      loadInFlight.current = false;
      if (valid()) setLoaded(true);
    }
  }, [token, id, navigation, invalidateObservations]);

  useEffect(() => {
    load();
  }, [load]);

  // Completion-based, foreground/focus-bound polling; no overlapping reads.
  // MAL-03: after a stop or the end, at most 15 more answers until the receipts are settled too. A failed read
  // does not count, so a lost connection does not leave the screen on its error.
  const settling = !!run && receiptsSettling(id, run) && settleReads.current < 15;
  useFocusPoll(async signal => {
    const before = currentRun.current;
    await load(signal);
    const now = currentRun.current;
    if (now && isLiveRunStatus(now.status)) settleReads.current = 0;
    else if (now && before && now !== before && !isLiveRunStatus(before.status)) settleReads.current++;
  }, { intervalMs: 4000, enabled: Boolean(run && (isLiveRunStatus(run.status) || settling)) });

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const fresh = observedUntil > Date.now();
  const statusFresh = statusUntil > Date.now();
  const location = RUN_LOCATION && fresh && computerUntil > Date.now() && run ? computerLocation(run) : null;
  const sources = RUN_COST_ATTRIBUTION && fresh ? observedSources(run?.costAttribution) : [];
  const isLive = run ? isLiveRunStatus(run.status) : false;
  const canStop = run ? isStoppableRunStatus(run.status) : false;
  const isRunning = run?.status === "RUNNING";
  const isFailed = run?.status?.toUpperCase() === "FAILED";
  const firstInput = (source: RunDetail | null, answered: ReadonlySet<string>) =>
    source?.id === id && isLiveRunStatus(source.status)
      ? source.approvals?.find((a) => a.type === "INPUT" && a.status === "PENDING" && !answered.has(a.id))
      : undefined;
  const pendingInput = firstInput(run, decisions.settled);
  const currentInput = () => firstInput(currentRun.current, decisions.settled);
  const answer = draft && draft.id === pendingInput?.id ? draft.text : "";
  const checked = checkAnswer(answer);
  useKeptText(`steer:${id}`, steer, text => {
    latestGuidance.current = { text };
    setGuidance(latestGuidance.current);
  });
  useKeptText(pendingInput ? `run-answer:${pendingInput.id}` : null, answer, text => {
    if (!pendingInput) return;
    latestAnswer.current = { id: pendingInput.id, text };
    setDraft(latestAnswer.current);
  });
  const motionState = runMotion(run?.status, run?.approvals?.some((approval) => approval.status === "PENDING" && !decisions.settled.has(approval.id)), Boolean(run?.error));
  const waitsFor = run ? milestoneWait(run) : null;
  const motionLabel = motionState === "attention"
    ? t("companion.approvalTitle")
    : motionState === "error"
      ? t("status.failed")
      : run?.status
        ? t(runStatusLabelKey(run.status))
        : t("runDetail.headerFallback");
  const cost =
    typeof run?.costUsd === "number"
      ? run.costUsd
      : run?.costUsd != null
      ? Number(run.costUsd)
      : null;
  const budget =
    typeof run?.budgetUsd === "number"
      ? run.budgetUsd
      : run?.budgetUsd != null
      ? Number(run.budgetUsd)
      : null;

  const runExplain = async () => {
    if (!token || !run || explainBusy) return;
    // Apple 5.1.2(i): explain runs the tenant LLM over the failed run's context
    // — gate on AI consent, same as steer/trigger (E8 Q3: close the gap).
    if (aiConsentAt === null) {
      setConsentSheetVisible(true);
      return;
    }
    setExplainBusy(true);
    setExplainErr(null);
    try {
      const res = await api.explainRun(token, run.id);
      setExplain(res);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setExplainErr(e instanceof OfflineBlockedError ? t("chat.errOfflineBlocked") : errorMessage(e, t("runExplain.error")));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setExplainBusy(false);
    }
  };

  const confirmStop = () => {
    if (!current() || !token || !run || !canStop || stopInFlight.current) return;
    const session = getAuthSessionSnapshot();
    if (session.token !== token) return;
    const runId = run.id;
    const visit = blurRevision.current;
    const sameVisit = () => navigation.isFocused() && visit === blurRevision.current;
    const eligible = () => current() && sameVisit() && isAuthSessionCurrent(session) &&
      currentRun.current?.id === runId && isStoppableRunStatus(currentRun.current.status);
    if (!eligible()) return;
    // Only when this phone holds a delivery for this run (AJS-08 b, OFF).
    const record = heldStop(runId, session, phone);
    Alert.alert(t("runDetail.stopTitle"), t("runDetail.stopBody") + (record ? "\n\n" + t("signedStop.prompt") : ""), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("runDetail.stop"), style: "destructive",
        onPress: async () => {
          if (stopInFlight.current || !eligible()) return;
          stopInFlight.current = true;
          setStopBusy(true);
          try {
            const stopping = api.stopRun(token, runId, { canReplayAfterRefresh: eligible });
            // The Stop above is already on its way and never waits for the signed record.
            if (record) void record(outcome => {
              if (mounted.current && currentScope.current === scope && isAuthSessionCurrent(session) && sameVisit())
                announceCommand(t(`signedStop.${outcome}`));
            });
            const result = await stopping;
            if (isAuthSessionCurrent(session)) noteRunStatus(session, runId, result.status);
            if (!current() || !isAuthSessionCurrent(session)) return;
            stopRevision.current++;
            if (currentRun.current?.id === runId) {
              currentRun.current = { ...currentRun.current, status: result.status };
            }
            invalidateObservations();
            setRun((current) => current?.id === runId ? { ...current, status: result.status } : current);
            if (sameVisit()) {
              announceCommand(t(runStatusLabelKey(result.status)));
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
          } catch (e) {
            if (!eligible()) return;
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            Alert.alert(t("common.error"), errorMessage(e, t("runDetail.stopFailed")));
          } finally {
            stopInFlight.current = false;
            if (current()) setStopBusy(false);
          }
        },
      },
    ]);
  };

  const editSteer = (text: string) => {
    if (!current()) return;
    latestGuidance.current = { text };
    setGuidance(latestGuidance.current);
    setSteerMsg(null);
  };

  const sendSteer = async () => {
    if (!current() || !token || !run || !steer.trim() || steerInFlight.current) return;
    const owner = getAuthSessionSnapshot();
    const visit = blurRevision.current;
    const consent = useAppStore.getState().aiConsentAt;
    if (owner.token !== token || !navigation.isFocused() || guidance !== latestGuidance.current) return;
    if (!consent) {
      setConsentSheetVisible(true);
      return;
    }
    const eligible = () => current() && navigation.isFocused() && visit === blurRevision.current &&
      guidance === latestGuidance.current && isAuthSessionCurrent(owner) &&
      consent === aiConsentAt && useAppStore.getState().aiConsentAt === consent &&
      !stopInFlight.current && currentRun.current?.id === run.id && isLiveRunStatus(currentRun.current.status);
    if (!eligible()) return;
    steerInFlight.current = true;
    setSteerBusy(true);
    setSteerMsg(null);
    try {
      const outcome = await withOfflineFallback((opts) => {
        if (!eligible()) throw new Error("Steering no longer available");
        return api.steerRun(token, run.id, steer.trim(), { ...opts, canReplayAfterRefresh: eligible });
      });
      if (!outcome.ran || !current() || !isAuthSessionCurrent(owner) ||
          currentRun.current?.id !== run.id || guidance !== latestGuidance.current) return;
      if (outcome.result?.success !== true) throw new Error("Invalid steering acknowledgement");
      const notify = eligible();
      editSteer("");
      if (!notify) return;
      const message = t("runDetail.steerSent");
      setSteerMsg(message);
      announceCommand(message);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      if (!eligible()) return;
      const message = errorMessage(e, t("runDetail.steerFailed"));
      setSteerMsg(message);
      announceCommand(message);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      if (current() && isAuthSessionCurrent(owner)) {
        steerInFlight.current = false;
        setSteerBusy(false);
      }
    }
  };

  const submitAnswer = useApprovalDecision({
    scopeKey: scope,
    shared: decisions,
    captureSession: getAuthSessionSnapshot,
    isSessionCurrent: (owner) => !!owner.token && isAuthSessionCurrent(owner),
    request: async (approvalId, decision, note) => {
      const owner = getAuthSessionSnapshot();
      const consent = useAppStore.getState().aiConsentAt;
      const revision = blurRevision.current;
      // Both cloud confirmation and a shared token refresh may outlive this visit.
      const eligible = () => current() && navigation.isFocused() && revision === blurRevision.current &&
        !stopInFlight.current && !!owner.token && isAuthSessionCurrent(owner) &&
        !!consent && useAppStore.getState().aiConsentAt === consent &&
        latestAnswer.current === draft && currentInput()?.id === approvalId;
      try {
        const outcome = await withOfflineFallback((opts) => {
          if (!owner.token || !eligible()) throw new Error("Input no longer available");
          return api.decideApproval(owner.token, approvalId, decision, note, { ...opts, canReplayAfterRefresh: eligible });
        });
        if (!outcome.ran && eligible()) {
          if (draft?.id === approvalId) {
            latestAnswer.current = { ...draft, cancelled: true };
            setDraft(latestAnswer.current);
          }
        }
        return outcome;
      } catch (error) {
        // Share definitive server closures even after leaving this visit.
        if (decideFailureKind(error) !== "other") throw error;
        // A vetoed replay surfaces the original 401. Keep it off the next visit.
        if (!eligible()) return { ran: false };
        throw error;
      }
    },
    onBusy: (approvalId, busy) => {
      if (current()) setBusyInput(active => busy ? approvalId : active === approvalId ? null : active);
    },
    onCommit: () => { void load(); },
    onSuccess: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); },
    onBlocked: (reason, why) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), saidHandoff(reason, why) ?? t("approvals.handoffIncomplete", { reason: t("approvals.handoffNeedsAttention") }));
    },
    onError: (e) => {
      if (decideFailureKind(e) !== "other") void load();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      const refused = refusalKey(e);
      Alert.alert(t("common.error"), refused ? t(refused) : errorMessage(e, t("approvals.decideFailed")));
    },
  });

  const answerHere = () => current() && navigation.isFocused() && answerVisit === blurRevision.current;
  const sendAnswer = () => {
    if (!answerHere() || stopInFlight.current || latestAnswer.current !== draft || !pendingInput || pendingInput.descriptionCut || !checked.ok || currentInput()?.id !== pendingInput.id) return;
    // ask_user sends user text back to the running model.
    if (!useAppStore.getState().aiConsentAt) {
      setConsentSheetVisible(true);
      return;
    }
    return submitAnswer(pendingInput.id, "APPROVED", checked.note, answerHere);
  };

  // ── Header sub-row: running ember dot + run id ──
  const runIdShort = run ? `run_${run.id.slice(0, 6)}` : "";
  const headerSubRow = run ? (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}
    >
      {isRunning && (
        <StatusDot status="running" size={6} ping={isRunning} />
      )}
      <Text
        style={{
          fontFamily: "Inter_400Regular",
          fontSize: 11,
          color: colors.textFaint,
          letterSpacing: 0,
        }}
      >
        {isRunning ? t("runDetail.runningPrefix") : ""}
        {runIdShort}
      </Text>
    </View>
  ) : null;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <MeshBackground />

      {/* Header — title + running sub-row */}
      <BackHeader
        title={
          <View>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
                fontSize: 20,
                color: colors.textPrimary,
                letterSpacing: 0,
              }}
            >
              {jobName(run?.pipeline?.name, t) ?? t("runDetail.headerFallback")}
            </Text>
            {headerSubRow}
          </View>
        }
      />

      {loaded && run && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 8 }}>
          <BrandMascot state={motionState} size={80} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
              {motionLabel}
            </Text>
            {waitsFor ? waitsFor.name
              ? <ExactLine parts={around(name => t("runDetail.waitsMilestone", { name }), [waitsFor.name])} style={{ fontFamily: "Inter_500Medium", fontSize: 13, lineHeight: 19, color: colors.textPrimary }} />
              : <Text style={{ fontFamily: "Inter_500Medium", fontSize: 13, lineHeight: 19, color: colors.textPrimary }}>{t("runDetail.waitsMilestoneUnnamed")}</Text>
              : null}
            {MEMORY_ASK ? <RunMemoryHint shown={memoryAskAt !== null} onPress={() => page.current?.scrollTo({ y: memoryAskAt ?? 0 })} /> : null}
          </View>
        </View>
      )}

      <ScrollView
        cssInterop={false}
        ref={page}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: isLive ? 16 : 40,
        }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.text2}
          />
        }
      >
        {token && run && run.id === id && <OrderedReviewsNotice runId={run.id} />}
        {token && run && run.id === id && <RunChat id={run.id} eligible={answerHere} />}
        {canStop ? (
          <Button
            onPress={confirmStop}
            variant="danger"
            icon="stop"
            ownRow
            loading={stopBusy}
            style={{ marginBottom: 12 }}
          >
            {t("runDetail.stop")}
          </Button>
        ) : null}
        {stopRecord ? (
          <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>{t(`signedStop.${stopRecord}`)}</Text>
        ) : null}
        {loadError && run ? (
          <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 12 }}>
            {loadError}
          </Text>
        ) : null}
        {!loaded ? (
          <>
            <Skeleton height={56} radius={radii.md} style={{ marginBottom: 10 }} />
            <Skeleton height={100} radius={radii.md} style={{ marginBottom: 10 }} />
            <Skeleton height={100} radius={radii.md} />
          </>
        ) : !run ? (
          <EmptyState
            icon="bolt"
            title={loadError ? t("common.error") : t("runDetail.notFound")}
            description={loadError ?? undefined}
            actionLabel={loadError ? t("common.retry") : undefined}
            onAction={loadError ? load : undefined}
          />
        ) : (
          <>
            {/* MOB-06 b: observed host (absent = unknown) and the spend-stop offers, both only from a fresh server read. */}
            {statusFresh ? <RunHostLine run={run} computerLive={hostComputerUntil > Date.now()} /> : null}
            <RunExecutorLine run={run} fresh={statusFresh} computerLive={hostComputerUntil > Date.now()} />
            {/* KOD-02: a run started for one computer says whether it was seen there. */}
            {statusFresh && computerTargetEnabled() && typeof run.targetComputerId === "string" ? (
              <CodeTaskMachineLine run={run} targetId={run.targetComputerId} runId={id} live={hostComputerUntil > Date.now()} />
            ) : null}
            {statusFresh ? <SpendStopNotice run={run} onEnd={canStop ? confirmStop : undefined} /> : null}
            <RunCostApproval value={run.costConsent} />
            {RUN_LOCATION && fresh && run.status === "RUNNING" && run.executionHost === "server" ? (
              <Text style={{ color: colors.textPrimary, marginBottom: 12 }}>{t("runDetail.onServer")}</Text>
            ) : null}
            {location ? (
              <Text style={{ color: colors.textPrimary, marginBottom: 12 }}>
                {t("runDetail.onComputer", { computer: location.computer })}
              </Text>
            ) : null}
            {sources.length > 0 && (
              <View style={{ gap: 6, marginBottom: 12 }}>
                <Text style={{ color: colors.textPrimary }}>{t("runDetail.observed")}</Text>
                {sources.map(({ model, keySource, payer }, index) => (
                  <Text key={index} style={{ color: colors.textMuted }}>
                    {model === "unknown" ? t("status.unknown") : model}
                    {" · "}{t(keySource === "byok-default" ? "runDetail.defaultKey" : keySource === "byok-fallback" ? "runDetail.fallbackKey" : keySource === "member" ? "runDetail.memberKey" : "status.unknown")}
                    {" · "}{t(payer === "tenant" ? "runDetail.workspacePayer" : payer === "member" ? "runDetail.memberPayer" : "status.unknown")}
                  </Text>
                ))}
              </View>
            )}
            {/* Run-level error */}
            {run.error ? (
              <GlassCard
                tint={colors.surface}
                borderColor={colors.danger + "47"}
                style={{ marginBottom: 12 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <Icon name="error" size={14} color={colors.danger} />
                  <Text
                    style={{
                      fontFamily: "Inter_400Regular",
                      fontSize: 10.5,
                      color: colors.danger,
                      textTransform: "uppercase",
                      letterSpacing: 0,
                    }}
                  >
                    {t("runDetail.runError")}
                  </Text>
                </View>
                <RefusalText
                  {...saidRunError(run.error, run.errorReason)}
                  style={{
                    fontSize: 12,
                    color: colors.danger,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 18,
                    opacity: 0.9,
                  }}
                />

                {/* AI explain affordance (D2) — only for FAILED runs */}
                {isFailed ? (
                  <Pressable
                    cssInterop={false}
                    onPress={runExplain}
                    disabled={explainBusy}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 7,
                      alignSelf: "flex-start",
                      marginTop: 12,
                      paddingVertical: 7,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      backgroundColor: colors.selected,
                      opacity: explainBusy ? 0.6 : pressed ? 0.8 : 1,
                    })}
                  >
                    <Icon name="auto_awesome" size={14} color={colors.text2} />
                    <Text
                      style={{
                        fontFamily: "Inter_600SemiBold",
                        fontSize: 12.5,
                        color: colors.text2,
                      }}
                    >
                      {explainBusy ? t("runExplain.loading") : t("runExplain.button")}
                    </Text>
                  </Pressable>
                ) : null}

                {explainErr ? (
                  <Text
                    style={{
                      fontFamily: "Inter_400Regular",
                      fontSize: 11.5,
                      color: colors.textSecondary,
                      marginTop: 10,
                    }}
                  >
                    {explainErr}
                  </Text>
                ) : null}

                {/* Calm AI-explanation panel below the raw error */}
                {explain ? (
                  <View
                    style={{
                      marginTop: 12,
                      padding: 13,
                      borderRadius: radii.sm,
                      backgroundColor: colors.selected,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 7 }}>
                      <Icon name="auto_awesome" size={14} color={colors.text2} />
                      <Text
                        style={{
                          fontFamily: "Inter_400Regular",
                          fontSize: 10,
                          color: colors.text2,
                          textTransform: "uppercase",
                          letterSpacing: 0,
                        }}
                      >
                        {t("runExplain.title")}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontFamily: "Inter_400Regular",
                        fontSize: 13,
                        color: colors.textPrimary,
                        lineHeight: 19,
                      }}
                    >
                      {explain.explanation}
                    </Text>
                    {explain.suggestedFix ? (
                      <View style={{ flexDirection: "row", gap: 7, marginTop: 9, alignItems: "flex-start" }}>
                        <View style={{ marginTop: 1 }}>
                          <Icon name="build" size={14} color={colors.text2} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text
                            style={{
                              fontFamily: "Inter_400Regular",
                              fontSize: 9.5,
                              color: colors.textFaint,
                              textTransform: "uppercase",
                              letterSpacing: 0,
                              marginBottom: 2,
                            }}
                          >
                            {t("runExplain.fix")}
                          </Text>
                          <Text
                            style={{
                              fontFamily: "Inter_400Regular",
                              fontSize: 12.5,
                              color: colors.textPrimary,
                              lineHeight: 18,
                            }}
                          >
                            {explain.suggestedFix}
                          </Text>
                        </View>
                      </View>
                    ) : null}
                    <Text
                      style={{
                        fontFamily: "Inter_400Regular",
                        fontSize: 10,
                        color: colors.textFaint,
                        fontStyle: "italic",
                        marginTop: 9,
                      }}
                    >
                      {t("runExplain.disclaimer")}
                    </Text>
                  </View>
                ) : null}
              </GlassCard>
            ) : null}

            {settled && token && run.id === id ? (
              <GlassCard>
                <Text style={{ color: colors.textMuted }}>{t("cost.settled")}</Text>
                <Text selectable style={{ color: colors.textPrimary, writingDirection: "ltr" }}>{settled}</Text>
              </GlassCard>
            ) : null}

            {token && !loadError && run.id === id ? <RunReceipts runId={id} detail={run} /> : null}

            {/* ── Burn meter (D3): live spend vs budget bar ── */}
            {cost != null ? (
              <BurnMeterCard
                costUsd={cost}
                budgetUsd={budget}
                live={isRunning}
                t={t}
              />
            ) : null}

            {/* A question the server closed because what it asked about is gone: why nobody has to answer. */}
            {[...new Set((run.approvals ?? []).map(goneKey))].map((key) => key && (
              <Text key={key} style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, lineHeight: 18, color: colors.textSecondary, marginBottom: 12 }}>{t(key)}</Text>
            ))}

            {/* Agent → human: ask_user question (run paused on INPUT) */}
            {pendingInput ? (
              <GlassCard
                tint={colors.surface}
                                style={{ marginBottom: 12 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <Icon name="contact_support" size={16} color={colors.dotApproval} />
                  <Text
                    style={{
                      fontFamily: "Inter_600SemiBold",
                      fontSize: 13,
                      color: colors.approval,
                    }}
                  >
                    {t("runDetail.askUserTitle")}
                  </Text>
                </View>
                <ExactText
                  text={wholeQuestion(pendingInput)}
                  style={{
                    fontSize: 13,
                    color: colors.textPrimary,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 19,
                    marginBottom: 12,
                  }}
                />
                {waitingLines(pendingInput, (at) => formatDate(at, waitingDate), t)?.map((line) => (
                  <Text key={line} style={{ fontFamily: "Inter_400Regular", fontSize: 12, lineHeight: 17, color: colors.textSecondary, marginBottom: 10 }}>{line}</Text>
                ))}
                {pendingInput.descriptionCut ? (
                  // Nobody answers a question of which only the beginning is here; the Approvals tab keeps the no.
                  <>
                    <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium", marginBottom: 10 }}>{t("approvals.artifactCut")}</Text>
                    <Button variant="ghost" onPress={() => router.push("/(tabs)/approvals")} fullWidth>
                      {t("inbox.approvalsTitle")}
                    </Button>
                  </>
                ) : (<>
                <TextInput
                  key={pendingInput.id}
                  value={answer}
                  editable={busyInput !== pendingInput.id}
                  onChangeText={(text) => {
                    if (!answerHere() || currentInput()?.id !== pendingInput.id) return;
                    latestAnswer.current = { id: pendingInput.id, text };
                    setDraft(latestAnswer.current);
                  }}
                  accessibilityLabel={t("runDetail.answerLabel")}
                  placeholder={t("runDetail.answerPlaceholder")}
                  placeholderTextColor={colors.textFaint}
                  multiline
                  style={{
                    backgroundColor: colors.surfaceVariant,
                    borderRadius: radii.sm,
                    padding: 12,
                    color: colors.textPrimary,
                    fontFamily: "Inter_400Regular",
                    fontSize: 13,
                    minHeight: 64,
                    textAlignVertical: "top",
                    marginBottom: 10,
                  }}
                />
                {!checked.ok && checked.reason === "too_long" ? (
                  <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 10 }}>
                    {t("relayChat.tooLong", { length: answer.trim().length, max: ANSWER_MAX_CHARS })}
                  </Text>
                ) : draft?.id === pendingInput.id && draft.cancelled ? (
                  <Text accessibilityRole="alert" style={{ color: colors.text2, marginBottom: 10 }}>
                    {t("relayChat.notSent")}
                  </Text>
                ) : null}
                <Button
                  onPress={sendAnswer}
                  disabled={stopBusy || !checked.ok}
                  loading={busyInput === pendingInput.id}
                  icon="send"
                  fullWidth
                >
                  {t("runDetail.sendAnswer")}
                </Button>
                </>)}
              </GlassCard>
            ) : null}

            {/* Step stream */}
            {(run.steps ?? []).length === 0 ? (
              <View style={{ marginTop: 24 }}>
                <EmptyState icon="account_tree" title={t("runDetail.noSteps")} />
              </View>
            ) : (
              <View style={{ marginTop: 4 }}>
                {(run.steps ?? []).map((s, idx) => (
                  <StepNode
                    key={s.id ?? idx}
                    step={s}
                    isLast={idx === (run.steps ?? []).length - 1}
                  />
                ))}
              </View>
            )}

            {token ? <SavePlaybookSection token={token} runId={run.id} status={run.status} /> : null}

            {/* Report objectionable AI output (Apple 1.2 / Play AI-GC) */}
            <ReportOutputRow target={`run:${run.id}`} />

            {/* SOH-06: nothing may stand under it. */}
            {MEMORY_ASK && token && run.id === id ? <RunMemoryAsk run={run} onPlace={setMemoryAskAt} /> : null}
            {token && run.id === id ? <KeptMedia run={run} /> : null}
          </>
        )}
      </ScrollView>

      {/* Sticky steer composer — only shown while live */}
      {isLive && (
        <SteerComposer
          value={steer}
          onChange={editSteer}
          onSend={sendSteer}
          busy={steerBusy}
          feedback={steerMsg}
        />
      )}
    </KeyboardAvoidingView>
  );
}
