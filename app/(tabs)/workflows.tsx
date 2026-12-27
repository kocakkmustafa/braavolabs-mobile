import { useTheme } from "../../lib/useTheme";
import { ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { useNavigation, useRouter } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { api, ApiError, OfflineBlockedError, type Pipeline, type Run } from "../../lib/api";
import { isComputerTask } from "../../lib/computerTarget";
import { acknowledgedRunId, launchBlockKey } from "../../lib/templateLaunch";
import { RUN_COST_CONSENT_PHONE } from "../../lib/decisionQueueConfig";
import { consentUnsupportedText } from "../../lib/runCostConsentCopy";
import { knownRefusal } from "../../lib/refusal";
import { confirmRunCost, refusedCostText, useRunCostConsent } from "../../lib/useRunCostConsent";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { radii } from "../../lib/theme";
import { wordSize } from "../../lib/buttonRow";
import { tileRow, type TileRow } from "../../lib/tileRow";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { compactNumber, currency, percent } from "../../lib/format";
import { timeAgo } from "../../lib/timeAgo";
import { describeJob, jobState, JOB_STATE_DOT, JOB_STATE_LABEL_KEY } from "../../lib/pipelines";
import { RunPlace } from "../../components/RunPlace";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { StatusDot } from "../../components/StatusDot";
import { Skeleton } from "../../components/Skeleton";
import { SectionHead } from "../../components/SectionHead";
import { EmptyState } from "../../components/EmptyState";
import { RunCostConsentSheet } from "../../components/RunCostConsentSheet";
import { useT, errorMessage, paidErrorMessage } from "../../lib/i18n";
import { PLAYBOOKS_PHONE } from "../../lib/decisionQueueConfig";

// ─── status helpers ────────────────────────────────────────────────────────────

type DotStatus = "running" | "completed" | "failed" | "paused" | "draft";

// PIPELINE_DOT removed: it keyed off `pipeline.status`, which no endpoint
// sends, so every lookup fell through to "draft". Pipeline rows now derive
// their dot from JOB_STATE_DOT (lib/pipelines.ts). RUN_DOT below stays —
// runs really do carry a status.

const RUN_DOT: Record<string, DotStatus> = {
  RUNNING: "running",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "paused",
  PENDING: "paused",
  WAITING_APPROVAL: "paused",
};



// ─── screen ───────────────────────────────────────────────────────────────────

export default function WorkflowsRoute() {
  const generation = useAppStore((s) => s.sessionGeneration);
  const tenant = useAppStore((s) => s.tenantId);
  const user = useAppStore((s) => s.user?.id);
  return <WorkflowsScreen key={JSON.stringify([generation, tenant, user])} />;
}

function WorkflowsScreen() {
  const { fontScale, width } = useWindowDimensions();
  // Large text: the header scrolls with the list, as on the home screen.
  const largeText = fontScale >= 1.5;
  const { colors, gradients } = useTheme();
  const RUN_DOT_COLOR: Record<string, string> = {
    RUNNING: colors.statusRunning,  // ember
    COMPLETED: colors.statusCompleted, // arc
    FAILED: colors.statusFailed,    // molten
    CANCELLED: colors.statusCancelled,
    PENDING: colors.statusPaused,
    WAITING_APPROVAL: colors.statusPaused,
  };
  const t = useT();
  const token = useAppStore((s) => s.token);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);
  const router = useRouter();
  const navigation = useNavigation();

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [stats, setStats] = useState<{
    totalRuns: number | null;
    successRate: number | null;
    cost: number | string | null;
  }>({ totalRuns: null, successRate: null, cost: null });
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Keep a synchronous lock as well as visual state: two taps can arrive
  // before React rerenders with the new triggeringId.
  const triggerInFlight = useRef<{ id: string; companyId: string; valid: boolean } | null>(null);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);

  const [owner] = useState(getAuthSessionSnapshot);
  // MAL-02: the cost offer awaiting the person's answer (flag RUN_COST_CONSENT_PHONE, OFF).
  const { askCost, sheet: costSheet } = useRunCostConsent(owner, navigation);
  const visibleRows = useRef<Pipeline[] | null>(null);

  const [expandedRuns, setExpandedRuns] = useState(false);
  const [visit, setVisit] = useState(0);
  const latestVisit = useRef(0);
  const runRows = useRef<Run[] | null>(null);
  useLayoutEffect(() => {
    runRows.current = runs;
    return () => { runRows.current = null; };
  }, [runs]);
  const currentRuns = () => runRows.current === runs && visit === latestVisit.current &&
    navigation.isFocused() && isAuthSessionCurrent(owner);

  // Retire the prompt even if the user returns before confirming. Keep the
  // synchronous lock until the pending operation has actually settled.
  useLayoutEffect(() => {
    const invalidate = () => {
      if (triggerInFlight.current) triggerInFlight.current.valid = false;
    };
    const unsubscribe = navigation.addListener("blur", () => {
      invalidate();
      setVisit(++latestVisit.current);
    });
    return () => { invalidate(); unsubscribe(); };
  }, [navigation, aiConsentAt]);

  // Revoke detached actions when the result arrives, before React paints it.
  const syncRows = useCallback((rows: Pipeline[]) => {
    visibleRows.current = rows;
    const pending = triggerInFlight.current;
    if (pending && !rows.some(p => p.id === pending.id && p.companyId === pending.companyId)) {
      pending.valid = false;
    }
  }, []);

  useLayoutEffect(() => {
    syncRows(pipelines);
    return () => { visibleRows.current = null; };
  }, [pipelines, syncRows]);

  const sequence = useRef(0);
  const [pipelineError, setPipelineError] = useState(false);
  const [runError, setRunError] = useState(false);
  const [statsError, setStatsError] = useState(false);
  const load = useCallback(async () => {
    if (!token || !isAuthSessionCurrent(owner)) return;
    const request = ++sequence.current;
    const current = () => request === sequence.current && visibleRows.current !== null && isAuthSessionCurrent(owner);
    const denied = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403);
    await Promise.all([
      api.listPipelines(token).then(rows => {
        if (!current()) return;
        if (!Array.isArray(rows)) {
          setPipelineError(true);
          return;
        }
        // A quick-run target must be unambiguous. Never choose one of
        // two records with the same route ID, even across workspaces.
        const unique = new Map<string, Pipeline | null>();
        for (const row of rows) {
          if (typeof row?.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(row.id)) continue;
          unique.set(row.id, unique.has(row.id) ? null : row);
        }
        const valid = [...unique.values()].filter((row): row is Pipeline => row !== null);
        syncRows(valid);
        setPipelines(valid);
        setPipelineError(rows.length > 0 && valid.length === 0);
      }).catch(error => {
        if (!current()) return;
        if (denied(error)) {
          syncRows([]);
          setPipelines([]);
        }
        setPipelineError(true);
      }),
      api.listRuns(token, 25, 0).then(data => {
        if (!current()) return;
        if (!Array.isArray(data?.runs)) {
          setRunError(true);
          return;
        }
        // Each fetched row becomes both a route segment and a React key.
        const seen = new Set<string>();
        const rows = data.runs.filter(row => {
          if (typeof row?.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(row.id) || seen.has(row.id)) return false;
          seen.add(row.id);
          return true;
        });
        runRows.current = rows;
        setRuns(rows);
        setRunError(data.runs.length > 0 && rows.length === 0);
      }).catch(error => {
        if (!current()) return;
        if (denied(error)) {
          runRows.current = null;
          setRuns([]);
        }
        setRunError(true);
      }),
      Promise.all([
        api.usage(token).catch(() => null),
        api.finance(token).catch(() => null),
      ]).then(([usage, finance]) => {
        if (!current()) return;
        setStatsError(!usage || !finance);
        setStats({
          totalRuns: usage?.totalRuns ?? null,
          successRate: usage?.successRate ?? null,
          cost: finance?.totalCostUsd ?? null,
        });
      }),
    ]);
    if (current()) setLoaded(true);
  }, [token, owner, syncRows]);

  useFocusPoll(load, { intervalMs: 12000 });

  const refreshingNow = useRef(false);
  const onRefresh = useCallback(async () => {
    if (refreshingNow.current || !navigation.isFocused() || !visibleRows.current || !isAuthSessionCurrent(owner)) return;
    refreshingNow.current = true;
    setRefreshing(true);
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      await load();
    } finally {
      refreshingNow.current = false;
      if (visibleRows.current && isAuthSessionCurrent(owner)) setRefreshing(false);
    }
  }, [load, navigation, owner]);

  const currentPipeline = useCallback((row: Pipeline) =>
    visit === latestVisit.current && navigation.isFocused() &&
    isAuthSessionCurrent(owner) && visibleRows.current?.includes(row),
  [visit, navigation, owner]);

  // List payloads may omit company state. Revalidate before each dispatch,
  // including a cloud retry after the user has considered the offline prompt.
  const triggerPipelineRun = useCallback(
    async (p: Pipeline) => {
      const { id, companyId } = p;
      if (!id || !companyId || triggerInFlight.current || !currentPipeline(p)) return;
      // Apple 5.1.2(i): explicit consent before a run can send workspace
      // data to a third-party AI provider.
      const consent = useAppStore.getState().aiConsentAt;
      if (!consent) {
        setConsentSheetVisible(true);
        return;
      }
      const attempt = { id, companyId, valid: true };
      const eligible = () => attempt.valid && navigation.isFocused() &&
        isAuthSessionCurrent(owner) && useAppStore.getState().aiConsentAt === consent;
      triggerInFlight.current = attempt;
      setTriggeringId(id);
      let sent = false;
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        const outcome = await withOfflineFallback(async (opts) => {
          sent = false;
          const readToken = useAppStore.getState().token;
          if (!readToken || !eligible()) return null;
          try {
            const fresh = await api.getPipeline(readToken, id);
            const sendToken = useAppStore.getState().token;
            if (!sendToken || !eligible()) return null;
            const blockKey = launchBlockKey(fresh, { pipelineId: id, companyId });
            if (blockKey !== null) {
              Alert.alert(t("common.error"), t(blockKey));
              return null;
            }
            // KOD-02: the computer is chosen on the workflow's own screen; nothing starts from this list.
            if (isComputerTask(fresh)) {
              router.push(`/workflows/${id}`);
              return null;
            }
            // MAL-02: the same limit, sheet and exact approval as on the workflow screen; there is no budget field here.
            const cost = RUN_COST_CONSENT_PHONE
              ? await confirmRunCost(askCost, { token: sendToken, pipelineId: id, eligible, opts })
              : null;
            if (cost && !cost.consent) {
              if (cost.text) Alert.alert(t("common.error"), cost.text);
              return null;
            }
            const startToken = useAppStore.getState().token;
            if (!startToken || !eligible()) return null;
            let run;
            sent = true;
            try {
              run = await api.triggerRun(startToken, id, undefined, { ...opts, canReplayAfterRefresh: eligible, costConsent: cost?.consent });
            } catch (e) {
              // Never resent on its own. If the limit moved, say so; the person starts again and sees the new limit.
              const text = cost ? await refusedCostText(e, cost.quote, { token: startToken, pipelineId: id, eligible, opts }) : null;
              if (!text) throw e;
              if (eligible()) Alert.alert(t("common.error"), text);
              return null;
            }
            // Same route contract as workflow detail. Never retry a POST
            // just because its acknowledgement was missing or malformed.
            const runId = acknowledgedRunId(run, { pipelineId: id, companyId });
            return runId;
          } catch (e) {
            // A late offline error must not open a prompt on another tab.
            if (!eligible()) return null;
            throw e;
          }
        });
        if (!eligible() || !outcome.ran || outcome.result === null) return;
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        router.push(`/runs/${outcome.result}`);
      } catch (e) {
        if (!eligible()) return;
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(
          t("common.error"),
          consentUnsupportedText(e) ?? knownRefusal(e) ?? (e instanceof ApiError && e.status === 409 && !e.code?.startsWith("REQUEST_")
            ? t("workflowDetail.companyConflict")
            // After the start was sent, neither a fault of the server nor an answer that can not be read says that nothing runs.
            : !sent || e instanceof OfflineBlockedError ? errorMessage(e, t("workflows.startRunFailed"))
            : paidErrorMessage(e, t("chat.startUnconfirmed"), t("chat.startUnconfirmed"))),
        );
      } finally {
        triggerInFlight.current = null;
        if (visibleRows.current) setTriggeringId(null);
      }
    },
    [askCost, currentPipeline, navigation, owner, router, setConsentSheetVisible, t],
  );

  // Was `status === RUNNING|ACTIVE`, which no endpoint ever sends — the
  // counter was structurally incapable of leaving zero. "How many are
  // running right now" is a property of RUNS, not of pipeline records, and
  // nothing here carries it. Count what the payload can actually prove:
  // jobs that are enabled AND on a schedule.
  const previewSize = 8;
  const remaining = loaded && !expandedRuns ? runs.length - previewSize : 0;
  const stale = (pipelineError && pipelines.length > 0) || (runError && runs.length > 0);
  const scheduledCount = !loaded || (pipelineError && !pipelines.length) ? "—" : pipelines.filter((p) => jobState(p) === "scheduled").length;

  const figures = [
    { value: compactNumber(stats.totalRuns), label: t("workflows.runs") },
    { value: percent(stats.successRate), label: t("workflows.success"), accent: colors.statusCompleted },
    { value: currency(stats.cost), label: t("workflows.spend") },
  ];
  const { columns, ...sizes } = tileRow(figures.map(f => ({ ...f, label: f.label.toUpperCase() })), 3, width - 36, 22, 9.5, fontScale);

  const top = (
    <Header
      expanded={largeText}
      titleSize={wordSize(t("nav.workflowsTitle"), 26, width - 40, fontScale)}
      title={t("nav.workflowsTitle")}
      subtitle={t("workflows.subtitle", { scheduled: scheduledCount, total: stats.totalRuns ?? "—" })}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      {!largeText && top}
      <RunCostConsentSheet {...costSheet} />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {largeText && <View style={{ marginHorizontal: -18 }}>{top}</View>}
        {loaded && (pipelineError || runError || statsError) && (
          <SectionHead
            title={t(stale ? "common.staleData" : "common.error")}
            action={t("common.retry")}
            onAction={onRefresh}
          />
        )}
        {/* ── 3-up KPI row; at large text two and one, or one below the other ── */}
        <View key={`kpi-${columns}`} testID="kpi-row" style={{ flexDirection: "row", flexWrap: columns === 3 ? "nowrap" : "wrap", gap: 10, marginBottom: 14 }}>
          {figures.map(figure => <KpiTile key={figure.label} {...figure} {...sizes} columns={columns} />)}
        </View>

        {/* ── Pipelines section ── */}
        <SectionHead title={t("workflows.pipelines")}
          {...(PLAYBOOKS_PHONE ? { action: t("playbook.title"), onAction: () => router.push("/playbooks") } : {})} />

        {!loaded ? (
          <GlassCard style={{ marginBottom: 14 }} padding={16}>
            <View style={{ gap: 10 }}>
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} height={58} radius={radii.sm} />
              ))}
            </View>
          </GlassCard>
        ) : pipelines.length === 0 ? (
          <GlassCard style={{ marginBottom: 14 }} padding={0}>
            <EmptyState icon="account_tree" title={t(pipelineError ? "common.error" : "workflows.noPipelines")} />
          </GlassCard>
        ) : (
          <View style={{ gap: 10, marginBottom: 14 }}>
            {pipelines.map((p) => {
              // Derived from real fields (enabled / trigger / lastRunAt) —
              // see lib/pipelines.ts for why `p.status` must not be read.
              const state = jobState(p);
              const dotStatus = JOB_STATE_DOT[state];
              const isTriggering = triggeringId === p.id;
              const isRunDisabled = triggeringId !== null;
              const caption = describeJob(p);

              return (
                <WorkflowRow
                  key={p.id}
                  onPress={() => {
                    if (!currentPipeline(p)) return;
                    Haptics.selectionAsync();
                    router.push(`/workflows/${p.id}`);
                  }}
                >
                  {/* status dot */}
                  {/* No ping: a pipeline record cannot tell us anything is
                      executing right now, so a live pulse would be theatre. */}
                  <StatusDot status={dotStatus} size={9} />

                  {/* name + meta */}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 14.5,
                        fontWeight: "500",
                        color: colors.textPrimary,
                        fontFamily: "Inter_600SemiBold",
                      }}
                    >
                      {p.name}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 10.5,
                        color: colors.textFaint,
                        fontFamily: "SpaceGrotesk_700Bold",
                        fontWeight: "400",
                        marginTop: 2,
                        letterSpacing: 0,
                      }}
                    >
                      {`${t(JOB_STATE_LABEL_KEY[state])} · ${t("workflows.stepCount", { n: p.steps?.length ?? 0 })}${caption.agoFrom ? ` · ${timeAgo(caption.agoFrom)}` : ""}`}
                    </Text>
                  </View>

                  {/* arc pill run button — btn-primary btn-sm */}
                  <Pressable
                    cssInterop={false}
                    onPress={() => triggerPipelineRun(p)}
                    disabled={isRunDisabled}
                    accessibilityRole="button"
                    accessibilityLabel={t("workflows.runA11y", { name: p.name })}
                    accessibilityState={{ disabled: isRunDisabled, busy: isTriggering }}
                    style={({ pressed }) => ({
                      opacity: isRunDisabled ? 0.55 : pressed ? 0.8 : 1,
                      transform: [{ scale: pressed ? 0.96 : 1 }],
                      borderRadius: radii.pill,
                      overflow: "hidden",
                      shadowColor: colors.primary,
                      shadowOpacity: 0.06,
                      shadowRadius: 6,
                      shadowOffset: { width: 0, height: 2 },
                    })}
                  >
                    <LinearGradient
                      colors={[gradients.brand[0], gradients.brand[1]]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={{
                        paddingVertical: 8,
                        paddingHorizontal: 14,
                        borderRadius: radii.pill,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          color: colors.onPrimary,
                          fontFamily: "Inter_600SemiBold",
                          fontWeight: "600",
                        }}
                      >
                        {isTriggering ? "…" : "▶"}
                      </Text>
                    </LinearGradient>
                  </Pressable>
                </WorkflowRow>
              );
            })}
          </View>
        )}

        {/* ── Recent runs section ── */}
        <SectionHead
          title={t("workflows.recentRuns")}
          action={remaining > 0 ? `${t("inbox.loadMore")} (${remaining})` : undefined}
          onAction={remaining > 0 ? () => {
            if (currentRuns()) setExpandedRuns(true);
          } : undefined}
        />

        {!loaded ? (
          <GlassCard padding={16}>
            <View style={{ gap: 8 }}>
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} height={50} radius={radii.sm} />
              ))}
            </View>
          </GlassCard>
        ) : runs.length === 0 ? (
          <GlassCard padding={0}>
            <EmptyState icon="bolt" title={t(runError ? "common.error" : "workflows.noRuns")} />
          </GlassCard>
        ) : (
          <View style={{ gap: 10 }}>
            {(expandedRuns ? runs : runs.slice(0, previewSize)).map((r) => {
              const statusUp = r.status as string;
              const dotStatus = RUN_DOT[statusUp] ?? "paused";
              const dotColor = RUN_DOT_COLOR[statusUp] ?? colors.textFaint;
              const isRisk = statusUp === "FAILED";

              return (
                <WorkflowRow
                  key={r.id}
                  onPress={() => {
                    if (!currentRuns()) return;
                    Haptics.selectionAsync();
                    router.push(`/runs/${r.id}`);
                  }}
                  borderAccent={isRisk ? colors.statusFailed : undefined}
                >
                  {/* ok / risk dot */}
                  <StatusDot
                    status={dotStatus}
                    color={dotColor}
                    ping={statusUp === "RUNNING"}
                    size={9}
                  />

                  {/* run name + id·time */}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 14,
                        fontWeight: "500",
                        color: colors.textPrimary,
                        fontFamily: "Inter_600SemiBold",
                      }}
                    >
                      {/* The workflow's name, not a truncated database id:
                          "run_cmrypm" tells the owner nothing about which of
                          their jobs this was. Falls back to the short id only
                          when the pipeline is not in the list we loaded. */}
                      {pipelines.find((p) => p.id === r.pipelineId)?.name ?? `run_${r.id.slice(0, 6)}`}
                    </Text>
                    <Text
                      style={{
                        fontSize: 10.5,
                        color: colors.textFaint,
                        fontFamily: "SpaceGrotesk_700Bold",
                        fontWeight: "400",
                        marginTop: 2,
                        letterSpacing: 0,
                      }}
                    >
                      {timeAgo(r.startedAt)}
                    </Text>
                    <RunPlace run={r} />
                  </View>

                  {/* cost */}
                  <Text
                    style={{
                      fontSize: 12,
                      color: colors.textSecondary,
                      fontFamily: "SpaceGrotesk_700Bold",
                      fontWeight: "600",
                    }}
                  >
                    {currency(r.costUsd, 2)}
                  </Text>
                </WorkflowRow>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// ─── WorkflowRow — flat steel-card list item ─────────────────────────────────────

interface WorkflowRowProps {
  children: ReactNode;
  onPress?: () => void;
  /** Optional left-edge accent stripe colour (e.g. molten for risk). */
  borderAccent?: string;
}

function WorkflowRow({ children, onPress, borderAccent }: WorkflowRowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      cssInterop={false}
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        opacity: pressed ? 0.75 : 1,
        transform: [{ scale: pressed ? 0.99 : 1 }],
      })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 13,
          paddingVertical: 14,
          paddingHorizontal: 15,
          borderRadius: radii.md,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          overflow: "hidden",
          position: "relative",
        }}
      >
        {/* — arc-blue top-edge rim light */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 18,
            right: 18,
            height: 1,
            backgroundColor: colors.selected,
          }}
        />
        {/* Optional risk/status left-edge stripe */}
        {borderAccent && (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: 2.5,
              backgroundColor: borderAccent,
              borderTopLeftRadius: radii.md,
              borderBottomLeftRadius: radii.md,
            }}
          />
        )}
        {children}
      </View>
    </Pressable>
  );
}

// ─── KpiTile — small metric chip ─────────────────────────────────────────────

function KpiTile({
  value,
  label,
  accent,
  columns,
  valueSize,
  labelSize,
}: {
  value: string;
  label: string;
  accent?: string;
} & TileRow) {
  const { colors } = useTheme();
  return (
    <GlassCard padding={14} style={columns === 3 ? { flex: 1 } : { flexGrow: 1, flexBasis: columns === 2 ? "48%" : "100%" }}>
      <Text
        style={{
          fontSize: valueSize,
          color: accent ?? colors.textPrimary,
          fontFamily: "SpaceGrotesk_700Bold",
          fontWeight: "700",
          letterSpacing: 0,
          lineHeight: 26,
        }}
      >
        {value}
      </Text>
      <Text
        style={{
          fontSize: labelSize,
          color: colors.textFaint,
          marginTop: 4,
          textTransform: "uppercase",
          letterSpacing: 0,
          fontFamily: "SpaceGrotesk_700Bold",
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </GlassCard>
  );
}
