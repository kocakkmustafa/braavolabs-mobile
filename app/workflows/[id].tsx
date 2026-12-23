import { AnimatedView } from "../../components/NativeAnimated";
import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { api, ApiError, OfflineBlockedError, type Pipeline, type PipelineCostEstimate } from "../../lib/api";
import { announceCommand } from "../../lib/announceCommand";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { useRevealAboveKeyboard } from "../../lib/useRevealAboveKeyboard";
import { getCompanyRunBlockKey } from "../../lib/companyLifecycle";
import { acknowledgedRunId, launchBlockKey, parseBudgetInput } from "../../lib/templateLaunch";
import { LaunchBudgetField } from "../../components/LaunchBudgetField";
import { ComputerTargetSection } from "../../components/ComputerTargetSection";
import { blockKey as targetBlockKey, computerTargetEnabled, isComputerTask, refusalKey, taskWork } from "../../lib/computerTarget";
import { useComputerTarget } from "../../lib/useComputerTarget";
import { RUN_COST_CONSENT_PHONE } from "../../lib/decisionQueueConfig";
import { approveOffer, buildOffer, checkApproval, limitChanged, parseQuoteReply, type Offer } from "../../lib/runCostConsent";
import { runCostCopy } from "../../lib/runCostConsentCopy";
import { DigestCard } from "../../components/DigestCard";
import { RunCostConsentSheet } from "../../components/RunCostConsentSheet";
import { createSequence, detailFailure, detailView, showStaleNotice } from "../../lib/loadState";

import { useReducedMotion } from "../../lib/useReducedMotion";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusPill } from "../../components/StatusPill";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { SectionHead } from "../../components/SectionHead";
import { useT, errorMessage } from "../../lib/i18n";
import { currency } from "../../lib/format";

// ─── Steel node dot + animated connector rail (pipeline stream) ────────
// Steps here describe the pipeline's STRUCTURE, not a run — neutral steel
// only. Real per-step run telemetry lives on the run detail screen.
interface ArcNodeProps {
  isLast?: boolean;
  /** Animate the rail in (show = mount-in effect). */
  show?: boolean;
}

function ArcNode({ isLast, show }: ArcNodeProps) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [scaleY] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (isLast || reduced) return;
    if (show) {
      Animated.timing(scaleY, {
        toValue: 1,
        duration: 450,
        delay: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [show, isLast, reduced, scaleY]);

  return (
    <View style={{ alignItems: "center", width: 28 }}>
      {/* Node dot — neutral steel */}
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: colors.surface,
          borderWidth: 2,
          borderColor: colors.outlineVariant,
          marginTop: 16,
          zIndex: 2,
        }}
      />

      {/* Connector rail — animated scaleY from top */}
      {!isLast && (
        <AnimatedView
          style={{
            width: 2,
            flex: 1,
            marginTop: 4,
            minHeight: 24,
            backgroundColor: colors.selected,
            borderRadius: 1,
            transformOrigin: "top",
            transform: reduced ? [] : [{ scaleY }],
          }}
        />
      )}
    </View>
  );
}

// ─── step card (replaces plain StepRow inside a steel card) ─────────────
interface PipelineStepProps {
  step: { name: string; description?: string };
  index: number;
  isLast: boolean;
  show: boolean;
}

function PipelineStep({ step, index, isLast, show }: PipelineStepProps) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(14));

  useEffect(() => {
    if (reduced || !show) return;
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 400,
        delay: index * 60,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 400,
        delay: index * 60,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [show, reduced, index, opacity, translateY]);

  return (
    <AnimatedView
      style={[
        { flexDirection: "row", gap: 14 },
        !reduced && { opacity, transform: [{ translateY }] },
      ]}
    >
      {/* Rail + node */}
      <ArcNode isLast={isLast} show={show} />

      {/* Step card */}
      <View style={{ flex: 1, paddingBottom: isLast ? 0 : 14 }}>
        <GlassCard
          tint={colors.surface}
          borderColor={colors.outlineVariant}
          padding={14}
          style={{ marginTop: 8 }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
            }}
          >
            {/* Step number */}
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 7,
                backgroundColor: colors.surfaceVariant,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  fontFamily: "SpaceGrotesk_700Bold",
                  color: colors.textFaint,
                }}
              >
                {index + 1}
              </Text>
            </View>

            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "600",
                  fontFamily: "Inter_600SemiBold",
                  color: colors.textPrimary,
                  letterSpacing: 0,
                }}
              >
                {step.name}
              </Text>
              {step.description && (
                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textMuted,
                    marginTop: 2,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 16,
                  }}
                >
                  {step.description}
                </Text>
              )}
            </View>
          </View>
        </GlassCard>
      </View>
    </AnimatedView>
  );
}

// ─── Cost estimate helpers (D3) ───────────────────────────────────────────────
// The API serialises Postgres NUMERIC as JSON *strings* — coerce defensively
// so a string-typed lowUsd/highUsd can never reach `.toFixed()` and crash the
// screen. Missing/malformed estimates stay unavailable rather than becoming free.
function fmtEstimateUsd(input: unknown): string {
  const value = typeof input === "number" || typeof input === "string" ? input : null;
  const n = Math.abs(Number(value));
  return currency(value, n === 0 || n >= 100 ? 0 : n < 0.01 ? 4 : n < 1 ? 3 : 2);
}

/** Pre-run cost estimate chip — always a range, always labelled an estimate. */
function CostEstimateRow({
  estimate,
  t,
}: {
  estimate: PipelineCostEstimate | null;
  t: (k: string, v?: Record<string, string | number>) => string;
}) {
  const { colors } = useTheme();
  if (!estimate) return null;

  let text: string;
  if (estimate.isFree) text = t("cost.estimateFree");
  else if (!estimate.configured) text = t("cost.estimateNotConfigured");
  else if (estimate.unknownModel) text = t("cost.estimateUnknown");
  else
    text = t("cost.estimate", {
      low: fmtEstimateUsd(estimate.lowUsd),
      high: fmtEstimateUsd(estimate.highUsd),
    });

  const showModel = estimate.configured && !estimate.unknownModel && !estimate.isFree;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        backgroundColor: colors.selected,
        borderWidth: 1,
        borderColor: colors.glassBorder,
        borderRadius: 12,
        paddingVertical: 9,
        paddingHorizontal: 12,
        marginBottom: 10,
      }}
    >
      <Icon name="payments" size={15} color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 12,
            color: colors.textSecondary,
          }}
        >
          {text}
          {showModel ? `  ·  ${estimate.model}` : ""}
        </Text>
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 10.5,
            color: colors.textFaint,
            marginTop: 2,
          }}
        >
          {t("cost.estimateNote")}
        </Text>
      </View>
    </View>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────
export default function WorkflowDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const generation = useAppStore((s) => s.sessionGeneration);
  const tenant = useAppStore((s) => s.tenantId);
  const user = useAppStore((s) => s.user?.id);
  return <WorkflowDetail key={JSON.stringify([generation, tenant, user, id])} id={id} />;
}

function WorkflowDetail({ id }: { id: string }) {
  const { colors } = useTheme();
  const t = useT();
  const navigation = useNavigation();
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const { scroll: digestScroll, section: digestSection } = useRevealAboveKeyboard();
  const [pipeline, setPipeline] = useState<Pipeline | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  // Controls staggered step-list animation; flips true after data loads.
  const [stepsVisible, setStepsVisible] = useState(false);
  // Pre-run cost ESTIMATE (D3) — advisory, never blocks Run.
  const [estimate, setEstimate] = useState<PipelineCostEstimate | null>(null);
  // Load failure is tracked apart from "no pipeline": null = last load fine.
  const [loadFailure, setLoadFailure] = useState<"notFound" | "failed" | null>(null);

  const view = detailView(loaded, pipeline !== null, loadFailure);
  // Only the latest load may write state, so a stale response can't overwrite a newer one.
  const [sequence] = useState(createSequence);
  const [owner] = useState(getAuthSessionSnapshot);
  const triggerInFlight = useRef(false);
  // MAL-02: the cost offer awaiting the person's answer (flag RUN_COST_CONSENT_PHONE, OFF).
  const [costOffer, setCostOffer] = useState<Offer | null>(null);
  // MOB-06 b: optional per-launch job budget text (USD); parsed strictly when Run is pressed.
  const [budgetText, setBudgetText] = useState("");
  const costAnswer = useRef<((ok: boolean) => void) | null>(null);
  const askCost = (offer: Offer) => new Promise<boolean>((resolve) => {
    costAnswer.current?.(false);
    costAnswer.current = resolve;
    setCostOffer(offer);
  });
  const answerCost = (ok: boolean) => {
    const resolve = costAnswer.current;
    costAnswer.current = null;
    setCostOffer(null);
    resolve?.(ok);
  };
  useEffect(() => () => { costAnswer.current?.(false); costAnswer.current = null; }, []);
  const runBlockKey = pipeline && pipeline.id === id && pipeline.companyId
    ? getCompanyRunBlockKey(pipeline.company?.status)
    : "workflowDetail.companyUnavailable";
  // A prompt belongs to one committed visit. Even returning to the same screen
  // after a blur must not reactivate old confirmations or late replies.
  const visit = useMemo(() => ({
    pipelineId: pipeline?.id, companyId: pipeline?.companyId, runBlockKey, aiConsentAt,
  }), [pipeline?.id, pipeline?.companyId, runBlockKey, aiConsentAt]);
  const activeVisit = useRef<typeof visit | null>(null);
  const blurRevision = useRef(0);
  // When the read behind `pipeline` began (a ref, so the screen's state slots stay as they were).
  const readStartedAt = useRef(0);
  useLayoutEffect(() => {
    activeVisit.current = visit;
    const unsubscribe = navigation.addListener("blur", () => { blurRevision.current++; });
    return () => { activeVisit.current = null; unsubscribe(); };
  }, [visit, navigation]);

  const load = useCallback(async () => {
    if (!token || !id) return;
    const ticket = sequence.next();
    const startedAt = performance.now(); // not the wall clock: it can be set back
    try {
      const p = await api.getPipeline(token, id);
      if (!sequence.isLatest(ticket)) return;
      readStartedAt.current = startedAt;
      setPipeline(p);
      setLoadFailure(null);
    } catch (e) {
      if (!sequence.isLatest(ticket)) return;
      const decision = detailFailure(e);
      setLoadFailure(decision.failure);
      if (decision.clearPipeline) setPipeline(null);
    }
    setLoaded(true);
    // Short microtask delay so layout settles before animating steps in.
    setTimeout(() => setStepsVisible(true), 80);
  }, [token, id, sequence]);

  useEffect(() => {
    load();
  }, [load]);

  // Best-effort cost estimate; a failure just hides the line.
  useEffect(() => {
    if (!token || !id) return;
    let cancelled = false;
    api
      .pipelineCostEstimate(token, id)
      .then((e) => { if (!cancelled) setEstimate(e); })
      .catch(() => { if (!cancelled) setEstimate(null); });
    return () => { cancelled = true; };
  }, [token, id]);

  // KOD-02: which computer, for a workflow the server calls a computer task (EXPO_PUBLIC_COMPUTER_TARGET, OFF).
  const target = useComputerTarget(pipeline, token);
  const reloadTarget = target.reload;
  // What stopped a start is read out: it stands below the button, away from the reader's place. iOS has no live region. Asked of the
  // switch, not of the workflow: "this is no longer a computer task" must be heard too.
  const speaks = computerTargetEnabled();
  const speakFeedback = speaks && Platform.OS === "ios";
  useEffect(() => { if (speakFeedback && feedback) announceCommand(feedback); }, [speakFeedback, feedback]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setStepsVisible(false);
    await Promise.all([load(), reloadTarget()]);
    setRefreshing(false);
  }, [load, reloadTarget]);

  const handleRun = async () => {
    const revision = blurRevision.current;
    const current = () => activeVisit.current === visit && revision === blurRevision.current &&
      navigation.isFocused() && isAuthSessionCurrent(owner);
    if (!token || !id || running || triggerInFlight.current || !current()) return;
    if (visit.pipelineId !== id || !visit.companyId || visit.runBlockKey !== null) return;
    // MOB-06 b: the budget is read once, here. An invalid value never starts a run; empty means none.
    const budgetParsed = parseBudgetInput(budgetText);
    if (budgetParsed.kind === "invalid") {
      setFeedback(t("launch.budgetInvalid"));
      return;
    }
    const budget = budgetParsed.kind === "ok" ? budgetParsed.budget : undefined;
    // Apple 5.1.2(i): consent before runs route data to AI providers.
    const consent = useAppStore.getState().aiConsentAt;
    if (!consent) {
      setConsentSheetVisible(true);
      return;
    }
    const eligible = () => current() && useAppStore.getState().aiConsentAt === consent;
    triggerInFlight.current = true;
    setRunning(true);
    setFeedback(null);
    // KOD-02: a start for a computer left the phone. From here on only a refusal says that no run exists.
    let asked = false;
    try {
      const outcome = await withOfflineFallback(async (opts) => {
        // Re-read the workflow on each attempt, including a one-off cloud retry.
        asked = false;
        const readToken = useAppStore.getState().token;
        if (!readToken || !eligible()) return null;
        try {
          const fresh = await api.getPipeline(readToken, id);
          const sendToken = useAppStore.getState().token;
          if (!sendToken || !eligible()) return null;
          const blockKey = launchBlockKey(fresh, { pipelineId: id, companyId: visit.companyId });
          if (blockKey !== null) {
            setFeedback(t(blockKey));
            return null;
          }
          // KOD-02: nothing is sent when the workflow became a computer task, or stopped being one, since the person looked.
          // Nor when its work is not the one on the screen.
          if (isComputerTask(fresh) !== target.active || (target.active && (!target.work || taskWork(fresh)?.hash !== target.work.hash))) {
            setPipeline(fresh);
            setFeedback(t("codeTask.changed"));
            return null;
          }
          let computerId: string | null = null;
          if (target.active) {
            const plan = await target.plan(sendToken, fresh, { pipelineId: id, companyId: visit.companyId }, { ...opts, canReplayAfterRefresh: eligible });
            if (!eligible()) return null;
            if (!plan?.ok) {
              setFeedback(t(plan ? targetBlockKey(plan.block) : "codeTask.listUnavailable"));
              return null;
            }
            computerId = plan.computerId;
          }
          let costConsent: { quoteId: string; upperBoundUsd: string | null } | undefined;
          let shown: Offer | null = null;
          if (RUN_COST_CONSENT_PHONE) {
            // MAL-02: read the limit, show it, and send only the person's exact approval of what was shown.
            const reply = parseQuoteReply(await api.costQuote(sendToken, id, { ...opts, canReplayAfterRefresh: eligible, budget }), id);
            if (!eligible()) return null;
            if (!reply) { setFeedback(runCostCopy("unreadable")); return null; }
            shown = buildOffer(reply.quote, Date.now());
            if (!(await askCost(shown))) return null;
            const approval = approveOffer(shown);
            if (!eligible()) return null;
            const check = checkApproval(approval, shown, id, Date.now());
            if (check !== "ok") { setFeedback(runCostCopy("expired")); return null; }
            costConsent = approval.consent;
          }
          const sendToken2 = useAppStore.getState().token;
          if (!sendToken2 || !eligible()) return null;
          let run;
          try {
            if (computerId !== null && target.work) {
              asked = true;
              const sent = await api.runOnComputer(sendToken2, id, computerId, target.work.hash, { ...opts, canReplayAfterRefresh: eligible, costConsent, budget });
              if (sent?.targetComputerId !== computerId) throw new Error("Invalid computer acknowledgement");
              run = sent;
            } else run = await api.triggerRun(sendToken2, id, undefined, { ...opts, canReplayAfterRefresh: eligible, costConsent, budget });
          } catch (e) {
            const refusal = computerId !== null && e instanceof ApiError ? refusalKey(e) : null;
            if (refusal !== null) {
              if (eligible()) setFeedback(t(refusal));
              void reloadTarget();
              if (refusal === "codeTask.changed") void load();
              return null;
            }
            // A refused start is never resent on its own. If the limit moved, say so; the person starts again and sees the new limit.
            if (costConsent && shown && e instanceof ApiError && (e.status === 409 || e.status === 400)) {
              const again = await api.costQuote(sendToken2, id, { ...opts, canReplayAfterRefresh: eligible, budget }).then((r) => parseQuoteReply(r, id), () => null);
              if (!eligible()) return null;
              const verdict = limitChanged(shown.quote, again?.quote ?? null);
              if (verdict === "changed") { setFeedback(runCostCopy("changed")); return null; }
              if (verdict === "unreadable") { setFeedback(runCostCopy("unreadable")); return null; }
            }
            throw e;
          }
          // Mirror the run deep-link ID contract in notifications.ts. A missing
          // acknowledgement after POST is an error, never an invitation to retry.
          const runId = acknowledgedRunId(run, { pipelineId: id, companyId: visit.companyId });
          return runId;
        } catch (e) {
          // Do not let a late offline error open a prompt on a different screen.
          if (!eligible() && (!asked || e instanceof OfflineBlockedError)) return null;
          throw e;
        }
      });
      if (!eligible() || !outcome.ran || outcome.result === null) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.push(`/runs/${outcome.result}`);
    } catch (e) {
      if (asked && !(e instanceof OfflineBlockedError || (e instanceof ApiError && e.status >= 400 && e.status < 500))) {
        if (eligible()) setFeedback(t("chat.startUnconfirmed"));
        else if (isAuthSessionCurrent(owner)) Alert.alert(t("common.error"), t("chat.startUnconfirmed"));
        return;
      }
      if (!eligible()) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setFeedback(e instanceof ApiError && e.status === 409
        ? t("workflowDetail.companyConflict")
        : errorMessage(e, t("workflowDetail.runFailed")));
    } finally {
      triggerInFlight.current = false;
      if (activeVisit.current) setRunning(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader
        title={pipeline?.name ?? t("workflowDetail.fallbackTitle")}
      />

      <RunCostConsentSheet offer={costOffer} onApprove={() => answerCost(true)} onCancel={() => answerCost(false)} />
      {/* The edge-to-edge window does not get shorter for the keyboard on Android; iOS stays as it was. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView
        {...digestScroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {view === "loading" ? (
          <Skeleton height={140} radius={20} />
        ) : view === "error" ? (
          <EmptyState
            icon="cloud_off"
            title={t("loadState.failedTitle")}
            description={t("loadState.failedBody")}
            actionLabel={t("common.retry")}
            onAction={load}
          />
        ) : view === "notFound" || !pipeline ? (
          <EmptyState icon="account_tree" title={t("workflows.notFound")} />
        ) : (
          <>
            {showStaleNotice(!!pipeline, loadFailure) && (
              <Text
                accessibilityRole="alert"
                style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, color: colors.text3, marginBottom: 10 }}
              >
                {t("loadState.failedTitle")}
              </Text>
            )}
            {/* ── Hero steel card: status + meta ──────────────────────── */}
            <GlassCard
              tint={colors.surface}
              borderColor={colors.outlineVariant}
              padding={18}
              style={{ marginBottom: 14 }}
            >
              {/* Pipeline name + status row */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 10,
                }}
              >
                {/* Arc-blue pipeline icon badge */}
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: colors.selected,
                    borderWidth: 1,
                    borderColor: colors.glassBorder,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon name="account_tree" size={18} color={colors.primary} />
                </View>

                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      fontFamily: "SpaceGrotesk_700Bold",
                      color: colors.textPrimary,
                      letterSpacing: 0,
                    }}
                  >
                    {pipeline.name}
                  </Text>
                  <View
                    style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3 }}
                  >
                    <StatusPill status={pipeline.status?.toLowerCase() ?? "draft"} />
                    <Text
                      style={{
                        fontSize: 11,
                        color: colors.textFaint,
                        fontFamily: "Inter_400Regular",
                      }}
                    >
                      ·
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        color: colors.textFaint,
                        fontFamily: "Inter_400Regular",
                      }}
                    >
                      {t("workflowDetail.stepCount", {
                        n: pipeline.steps?.length ?? 0,
                      })}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Description */}
              {pipeline.description && (
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textSecondary,
                    lineHeight: 20,
                    fontFamily: "Inter_400Regular",
                    marginBottom: 4,
                  }}
                >
                  {pipeline.description}
                </Text>
              )}
            </GlassCard>

            {/* ── Pre-run cost estimate (D3) — honest range ────────────── */}
            <CostEstimateRow estimate={estimate} t={t} />

            {/* ── SOH-09 d: scheduled digest (owner/admin controls) ────── */}
            {token ? (
              <View {...digestSection}>
                <DigestCard key={pipeline.id} pipeline={pipeline} token={token} readStartedAt={readStartedAt.current} />
              </View>
            ) : null}

            {/* ── Arc-pill run trigger ─────────────────────────────────── */}
            {runBlockKey && (
              <GlassCard padding={13} style={{ marginBottom: 10 }}>
                <Text accessibilityRole="alert" style={{ color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 13, lineHeight: 20 }}>
                  {t(runBlockKey)}
                </Text>
              </GlassCard>
            )}
            {target.active ? <ComputerTargetSection target={{ ...target, setChoice: (next) => { target.setChoice(next); setFeedback((f) => (["codeTask.chooseFirst", "codeTask.gone", "codeTask.listUnavailable"].some((key) => f === t(key)) ? null : f)); } }} disabled={running || runBlockKey !== null} /> : null}
            <LaunchBudgetField value={budgetText} onChange={(text) => { setBudgetText(text); setFeedback((f) => (f === t("launch.budgetInvalid") ? null : f)); }} editable={!running && runBlockKey === null} />
            <Button
              onPress={handleRun}
              loading={running}
              disabled={runBlockKey !== null}
              accessibilityHint={runBlockKey ? t(runBlockKey) : undefined}
              icon="play_arrow"
              fullWidth
              style={{ marginBottom: 14 }}
            >
              {t("workflowDetail.runPipeline")}
            </Button>

            {/* ── Feedback banner (arc-tinted) ─────────────────────────── */}
            {feedback && (
              <GlassCard
                tint={colors.selected}
                borderColor={colors.glassBorder}
                padding={13}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 16,
                }}
              >
                <Icon name="info" size={18} color={colors.primary} />
                <Text
                  accessibilityLiveRegion={speaks ? "polite" : undefined}
                  style={{
                    flex: 1,
                    fontSize: 12,
                    color: colors.textSecondary,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 18,
                  }}
                >
                  {feedback}
                </Text>
              </GlassCard>
            )}

            {/* ── pipeline stream — step list with arc node rail ── */}
            <SectionHead title={t("workflows.steps")} />

            {(pipeline.steps ?? []).length === 0 ? (
              <GlassCard padding={0}>
                <EmptyState icon="account_tree" title={t("workflows.noSteps")} />
              </GlassCard>
            ) : (
              <View style={{ paddingLeft: 4, paddingTop: 4, paddingBottom: 8 }}>
                {pipeline.steps.map((step: any, idx: number, arr: any[]) => (
                  <PipelineStep
                    key={idx}
                    step={{
                      name:
                        step.name ??
                        step.tool ??
                        t("workflowDetail.stepFallback", { n: idx + 1 }),
                      description: step.description,
                    }}
                    index={idx}
                    isLast={idx === arr.length - 1}
                    show={stepsVisible}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
