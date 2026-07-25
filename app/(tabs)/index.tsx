import { useCallback, useState } from "react";
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import {
  api,
  type ActivityLog,
  type Approval,
  type Company,
  type FinanceData,
  type HealthData,
  type Run,
  type UsageData,
  type UserMe,
} from "../../lib/api";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { colors, radii } from "../../lib/theme";
import { currency } from "../../lib/format";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { timeAgo } from "../../lib/timeAgo";
import { useT, errorMessage } from "../../lib/i18n";
import { LinearGradient } from "expo-linear-gradient";

const PAID_PLANS = new Set(["CREATOR", "PRO", "BUSINESS", "ENTERPRISE"]);
const WEB_DASHBOARD_URL = "https://braavolabs.com/login";

import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { CompanyRow } from "../../components/CompanyRow";
import { ActivityRow } from "../../components/ActivityRow";
import { filterActivity } from "../../lib/activity";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { StatusDot } from "../../components/StatusDot";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { initials } from "../../lib/format";

// ─── FORGE KPI tile (2-col grid) ─────────────────────────────────────────────

interface KpiTileProps {
  label: string;
  value: string | number;
  dotStatus?: "running" | "ok" | "risk";
  warn?: boolean;
  loaded?: boolean;
}

function KpiTile({
  label,
  value,
  dotStatus,
  warn,
  loaded = true,
}: KpiTileProps) {
  return (
    <GlassCard
      padding={14}
      style={{ flex: 1 }}
    >
      {/* label row with status dot */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 }}>
        {dotStatus && (
          <StatusDot
            status={
              dotStatus === "running"
                ? "running"
                : dotStatus === "risk"
                  ? "failed"
                  : "completed"
            }
            ping={dotStatus === "running"}
            size={7}
          />
        )}
        <Text
          style={{
            // flex so the label wraps inside the tile instead of being
            // clipped by it.
            flex: 1,
            fontFamily: "SpaceGrotesk_700Bold",
            fontSize: 9.5,
            letterSpacing: 0.9,
            textTransform: "uppercase",
            color: colors.textFaint,
          }}
          // At accessibility sizes one line reduced every tile to
          // "AKTIVE… / AUSGAB… / OFFENE… / ARBEITS…" — four unreadable
          // labels above four numbers with nothing to name them.
          numberOfLines={2}
        >
          {label}
        </Text>
      </View>
      {/* value */}
      {!loaded ? (
        <Skeleton width={60} height={28} />
      ) : (
        <Text
          style={{
            fontFamily: "SpaceGrotesk_700Bold",
            fontSize: 26,
            fontWeight: "600",
            lineHeight: 28,
            color: warn ? colors.warning : colors.textPrimary,
            letterSpacing: -0.5,
          }}
        >
          {value}
        </Text>
      )}
    </GlassCard>
  );
}

// ─── FORGE section label (mono, uppercase, dim) ───────────────────────────────

interface SectLabelProps {
  dotStatus?: "running" | "ok";
  children: string;
  action?: string;
  onAction?: () => void;
}

function SectLabel({ dotStatus, children, action, onAction }: SectLabelProps) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginTop: 18,
        marginBottom: 10,
      }}
    >
      {dotStatus && (
        <StatusDot
          status={dotStatus === "running" ? "running" : "completed"}
          ping={dotStatus === "running"}
          size={7}
        />
      )}
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontSize: 10,
          letterSpacing: 1.2,
          textTransform: "uppercase",
          color: colors.textFaint,
          flex: 1,
        }}
      >
        {children}
      </Text>
      {action && (
        <Pressable hitSlop={8} onPress={onAction}>
          <Text
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontSize: 11,
              color: colors.cyanBright,
            }}
          >
            {action}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

// ─── FORGE run row (mrun in mock) ─────────────────────────────────────────────

interface ForgeRunRowProps {
  run: Run;
  onPress: () => void;
}

function ForgeRunRow({ run, onPress }: ForgeRunRowProps) {
  const stepCount = Math.min(run.toolCalls ?? 0, 7) || 4;
  const completedSteps = run.status === "RUNNING" ? Math.max(1, Math.floor(stepCount * 0.6)) : stepCount;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
    >
      <GlassCard
        padding={0}
        style={{ marginBottom: 10 }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 11,
            paddingHorizontal: 15,
            paddingVertical: 13,
          }}
        >
          <StatusDot status="running" ping size={9} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontSize: 14,
                fontWeight: "500",
                color: colors.textPrimary,
              }}
            >
              {/* Still the short run id here: this section only lists RUNNING
                  runs (usually none), and naming them would cost the dashboard
                  another polled request purely for a label. Workflows → Recent
                  runs shows the workflow name, where pipelines are already
                  loaded. */}
              {`run_${run.id.slice(0, 8)}`}
            </Text>
            <Text
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontSize: 10.5,
                color: colors.textFaint,
                marginTop: 2,
              }}
            >
              {timeAgo(run.startedAt)}
            </Text>
            {/* step pips */}
            <View
              style={{ flexDirection: "row", alignItems: "center", marginTop: 7 }}
            >
              {Array.from({ length: stepCount }).map((_, i) => {
                const isDone = i < completedSteps - 1;
                const isNow = i === completedSteps - 1;
                return (
                  <View
                    key={i}
                    style={{ flexDirection: "row", alignItems: "center" }}
                  >
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        backgroundColor: isNow
                          ? colors.statusRunning
                          : isDone
                            ? colors.cobaltGlow
                            : colors.steelShadow,
                        shadowColor: isNow ? colors.statusRunning : undefined,
                        shadowOpacity: isNow ? 0.8 : 0,
                        shadowRadius: isNow ? 5 : 0,
                        shadowOffset: { width: 0, height: 0 },
                      }}
                    />
                    {i < stepCount - 1 && (
                      <View
                        style={{
                          width: 13,
                          height: 2,
                          backgroundColor: isDone ? colors.cobaltGlow : colors.steelShadow,
                        }}
                      />
                    )}
                  </View>
                );
              })}
            </View>
          </View>
          <Text
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontSize: 12,
              color: colors.textSecondary,
            }}
          >
            {currency(run.costUsd ?? 0, 2)}
          </Text>
        </View>
      </GlassCard>
    </Pressable>
  );
}

// ─── FORGE approval card (mappr in mock) ─────────────────────────────────────

interface ApprovalCardProps {
  approval: Approval;
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
}

function ApprovalCard({ approval, onApprove, onDeny }: ApprovalCardProps) {
  const t = useT();
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: "rgba(255,122,26,0.35)",
        borderRadius: radii.md,
        backgroundColor: "rgba(255,122,26,0.06)",
        padding: 15,
        marginBottom: 12,
        shadowColor: colors.warning,
        shadowOpacity: 0.15,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 0 },
      }}
    >
      {/* what */}
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontSize: 14,
          fontWeight: "500",
          color: colors.textPrimary,
        }}
        numberOfLines={1}
      >
        {approval.reason || t("dashboard.approvalRequired")}
      </Text>
      {/* why / agent */}
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontSize: 12,
          color: colors.textSecondary,
          marginTop: 3,
        }}
        numberOfLines={1}
      >
        {timeAgo(approval.createdAt)}
      </Text>
      {/* amount */}
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontSize: 24,
          fontWeight: "600",
          color: colors.warning,
          marginTop: 8,
          marginBottom: 12,
          letterSpacing: -0.5,
        }}
      >
        {currency(approval.costUsd ?? 0, 2)}
      </Text>
      {/* actions */}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            variant="primary"
            fullWidth
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onApprove(approval.id);
            }}
          >
            {t("approvals.approve")}
          </Button>
        </View>
        <View style={{ flex: 1 }}>
          <Button
            variant="ghost"
            fullWidth
            onPress={() => {
              Haptics.selectionAsync();
              onDeny(approval.id);
            }}
          >
            {t("dashboard.deny")}
          </Button>
        </View>
      </View>
    </View>
  );
}

// ─── Connection-error states (molten/ember per FORGE) ───────────────────────

/** Full error card — load failed and there's nothing cached to show. */
function ConnErrorCard({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <GlassCard padding={0} borderColor="rgba(255,77,77,0.35)" style={{ marginTop: 8 }}>
      <View style={{ alignItems: "center", paddingVertical: 48, paddingHorizontal: 24 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "rgba(255,77,77,0.08)",
            borderWidth: 1,
            borderColor: "rgba(255,77,77,0.25)",
            marginBottom: 20,
            shadowColor: colors.danger,
            shadowOpacity: 0.18,
            shadowRadius: 32,
            shadowOffset: { width: 0, height: 0 },
            elevation: 6,
          }}
        >
          <Icon name="cloud_off" size={36} color={colors.danger} />
        </View>
        <Text
          style={{
            fontSize: 18,
            fontWeight: "700",
            color: colors.textPrimary,
            fontFamily: "SpaceGrotesk_700Bold",
            letterSpacing: -0.3,
            textAlign: "center",
            marginBottom: 8,
          }}
        >
          {t("common.connError")}
        </Text>
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            textAlign: "center",
            lineHeight: 20,
            maxWidth: 260,
            fontFamily: "Inter_400Regular",
          }}
        >
          {t("common.connErrorSub")}
        </Text>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={t("common.retry")}
          style={({ pressed }) => ({
            opacity: pressed ? 0.7 : 1,
            marginTop: 20,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            borderRadius: radii.pill,
            borderWidth: 1,
            borderColor: "rgba(255,122,26,0.45)",
            backgroundColor: "rgba(255,122,26,0.10)",
            paddingVertical: 10,
            paddingHorizontal: 22,
          })}
        >
          <Icon name="refresh" size={16} color={colors.warning} />
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: colors.warning,
              fontFamily: "Inter_600SemiBold",
            }}
          >
            {t("common.retry")}
          </Text>
        </Pressable>
      </View>
    </GlassCard>
  );
}

/** Slim ember banner — load failed but cached data is still on screen. */
function StaleBanner({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: radii.sm,
        borderWidth: 1,
        borderColor: "rgba(255,122,26,0.35)",
        backgroundColor: "rgba(255,122,26,0.08)",
        paddingVertical: 8,
        paddingHorizontal: 12,
        marginTop: 8,
        marginBottom: 4,
      }}
    >
      <Icon name="cloud_off" size={15} color={colors.warning} />
      <Text
        numberOfLines={2}
        style={{
          flex: 1,
          fontSize: 11.5,
          color: colors.warning,
          fontFamily: "Inter_500Medium",
        }}
      >
        {t("common.staleData")}
      </Text>
      <Pressable
        onPress={onRetry}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={t("common.retry")}
        style={({ pressed }) => ({
          opacity: pressed ? 0.7 : 1,
          borderRadius: radii.pill,
          borderWidth: 1,
          borderColor: "rgba(255,122,26,0.45)",
          paddingVertical: 4,
          paddingHorizontal: 10,
        })}
      >
        <Text
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: colors.warning,
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {t("common.retry")}
        </Text>
      </Pressable>
    </View>
  );
}

// ─── MAIN SCREEN ─────────────────────────────────────────────────────────────

export default function DashboardScreen() {
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);
  const t = useT();

  const [health, setHealth] = useState<HealthData | null>(null);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [finance, setFinance] = useState<FinanceData | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [me, setMe] = useState<UserMe | null>(null);
  const [liveRuns, setLiveRuns] = useState<Run[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!token) return;
    // Each fetch keeps whatever is already on screen when it fails and
    // reports success/failure so we can surface an honest error state
    // instead of rendering happy empty states off missing data.
    const results = await Promise.all([
      api.health(token).then((d) => { setHealth(d); return true; }).catch(() => false),
      api.usage(token).then((d) => { setUsage(d); return true; }).catch(() => false),
      api.finance(token).then((d) => { setFinance(d); return true; }).catch(() => false),
      api.listCompanies(token).then((d) => { setCompanies(d); return true; }).catch(() => false),
      api
        // Fetch a wider page than we render: the audit log includes the
        // app's own reads, so filtering a 10-row page left almost nothing.
        // filterActivity drops read-shaped verbs — see lib/activity.ts.
        .activityLog(token, 40, 0)
        .then((d) => { setLogs(filterActivity(d.logs ?? [], 10)); return true; })
        .catch(() => false),
      api.me(token).then((d) => { setMe(d); return true; }).catch(() => false),
      api
        .listRuns(token, 10, 0)
        .then((d) => { setLiveRuns((d.runs ?? []).filter((r) => r.status === "RUNNING").slice(0, 5)); return true; })
        .catch(() => false),
      api
        .listApprovals(token, "PENDING")
        .then((list) => { setApprovals(list ?? []); return true; })
        .catch(() => false),
    ]);
    setLoaded(true);
    const okCount = results.filter(Boolean).length;
    setLoadError(okCount < results.length);
    // Nothing reachable at all — throw so useFocusPoll skips its
    // `lastUpdated` bump and the header doesn't claim a fresh sync.
    if (okCount === 0) throw new Error("Braavolabs API unreachable");
  }, [token]);

  const { lastUpdated } = useFocusPoll(fetchAll, { intervalMs: 15000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    try {
      await fetchAll();
    } catch {
      // Total connectivity failure — already surfaced via loadError.
    } finally {
      setRefreshing(false);
    }
  }, [fetchAll]);

  // Approve/Deny spend money (or halt a pipeline), so confirm first —
  // the same guard the Approvals tab uses. A single mis-tap on the
  // dashboard card must not debit a spend or stop a run silently.
  const decide = useCallback(
    async (id: string, decision: "APPROVED" | "REJECTED") => {
      if (!token) return;
      try {
        const outcome = await withOfflineFallback((opts) =>
          api.decideApproval(token, id, decision, undefined, opts),
        );
        if (!outcome.ran) return;
        setApprovals((prev) => prev.filter((a) => a.id !== id));
      } catch (e) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(t("common.error"), errorMessage(e, t("dashboard.decideFailed")));
      }
    },
    [token, t],
  );

  const handleApprove = useCallback(
    (id: string) => {
      if (!token) return;
      Alert.alert(t("dashboard.confirmApproveTitle"), t("dashboard.confirmApproveBody"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("approvals.approve"), style: "default", onPress: () => decide(id, "APPROVED") },
      ]);
    },
    [token, decide, t],
  );

  const handleDeny = useCallback(
    (id: string) => {
      if (!token) return;
      Alert.alert(t("dashboard.confirmDenyTitle"), t("dashboard.confirmDenyBody"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("dashboard.deny"), style: "destructive", onPress: () => decide(id, "REJECTED") },
      ]);
    },
    [token, decide, t],
  );

  // Greeting line matching mock: "X runs streaming · Y approvals waiting"
  const greetParts: string[] = [];
  const activeRunCount = health?.activeRuns ?? 0;
  const pendingCount = health?.pendingApprovals ?? 0;
  if (activeRunCount > 0)
    greetParts.push(t("dashboard.runsStreaming", { n: activeRunCount }));
  if (pendingCount > 0)
    greetParts.push(t("dashboard.approvalsWaiting", { n: pendingCount }));
  const greetLine =
    greetParts.length > 0 ? greetParts.join(" · ") : (lastUpdated ? t("dashboard.updatedAt", { time: timeAgo(lastUpdated.toISOString()) }) : t("dashboard.syncing"));

  // Spend display — show $Xk format matching mock's "$2.4k/4k" style
  const spendValue = finance?.totalCostUsd ?? 0;
  const spendDisplay =
    spendValue >= 1000
      ? `$${(spendValue / 1000).toFixed(1)}k`
      : currency(spendValue, 0);
  // Warn if spend is non-trivial (> $200 threshold as a proxy for the "warn ember" state)
  const spendWarn = spendValue > 200;

  // Error-vs-empty: with NOTHING fetched yet, zeros / "Quiet day" /
  // the welcome funnel would be fabrications — show the error card
  // instead. With cached data on screen, keep it visible and show the
  // slim stale-data banner only (poll blips never blank the screen).
  const hasData =
    !!health ||
    !!usage ||
    !!finance ||
    !!me ||
    companies.length > 0 ||
    logs.length > 0 ||
    liveRuns.length > 0 ||
    approvals.length > 0;
  const showConnError = loaded && loadError && !hasData;
  const showStaleBanner = loaded && loadError && hasData;

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />

      {/* ── Header ── */}
      <Header
        title={t("nav.commandCenter")}
        showLogo
        live
        subtitle={
          lastUpdated
            ? t("dashboard.liveUpdated", { time: timeAgo(lastUpdated.toISOString()) })
            : t("dashboard.liveSyncing")
        }
        trailing={
          <Pressable
            hitSlop={6}
            onPress={() => router.push("/settings")}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: radii.sm,
                backgroundColor: "rgba(255,255,255,0.04)",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.06)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <LinearGradient
                colors={["#60A5FA", "#3B82F6", "#2563EB"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 9,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color: colors.voidDeepest,
                    fontWeight: "700",
                    fontSize: 12,
                    fontFamily: "SpaceGrotesk_700Bold",
                  }}
                >
                  {initials(user?.name ?? user?.email ?? "U")}
                </Text>
              </LinearGradient>
            </View>
          </Pressable>
        }
      />

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 32,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* ── Offline / unreachable states ── */}
        {showStaleBanner && <StaleBanner onRetry={onRefresh} />}
        {showConnError && <ConnErrorCard onRetry={onRefresh} />}

        {/* ── Greeting status line (mono, dim) ── */}
        {loaded && !showConnError && (
          <Text
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontSize: 12,
              color: colors.textSecondary,
              marginTop: 4,
              marginBottom: 14,
              letterSpacing: 0.1,
            }}
          >
            {greetLine}
          </Text>
        )}

        {/* ── 2-col KPI grid (hidden when unreachable with no cache:
            zeros would be fabricated, not observed) ── */}
        {!showConnError && (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 4,
            }}
          >
            {/* Active runs — ember dot */}
            <View style={{ flexBasis: "48%", flexGrow: 1 }}>
              <KpiTile
                label={t("dashboard.kpiActiveRuns")}
                value={health?.activeRuns ?? 0}
                dotStatus="running"
                loaded={loaded}
              />
            </View>
            {/* Spend — warn with ember value if above threshold */}
            <View style={{ flexBasis: "48%", flexGrow: 1 }}>
              <KpiTile
                label={t("dashboard.kpiSpend")}
                value={spendDisplay}
                dotStatus="risk"
                warn={spendWarn}
                loaded={loaded}
              />
            </View>
            {/* Approvals — arc dot */}
            <View style={{ flexBasis: "48%", flexGrow: 1 }}>
              <KpiTile
                label={t("dashboard.pendingApprovals")}
                value={health?.pendingApprovals ?? 0}
                dotStatus="ok"
                loaded={loaded}
              />
            </View>
            {/* Connected workspaces — arc dot */}
            <View style={{ flexBasis: "48%", flexGrow: 1 }}>
              <KpiTile
                label={t("dashboard.kpiWorkspaces")}
                value={companies.length}
                dotStatus="ok"
                loaded={loaded}
              />
            </View>
          </View>
        )}

        {/* ── Live runs section ── */}
        {(loaded ? liveRuns.length > 0 : true) && (
          <>
            <SectLabel
              dotStatus="running"
              action={t("dashboard.viewArrow")}
              onAction={() => {
                Haptics.selectionAsync();
                router.replace("/(tabs)/companies");
              }}
            >
              {t("dashboard.liveRuns")}
            </SectLabel>
            {!loaded ? (
              <View style={{ gap: 10 }}>
                <Skeleton height={78} radius={radii.lg} />
                <Skeleton height={78} radius={radii.lg} />
              </View>
            ) : (
              liveRuns.slice(0, 3).map((run) => (
                <ForgeRunRow
                  key={run.id}
                  run={run}
                  onPress={() => {
                    Haptics.selectionAsync();
                    router.push(`/runs/${run.id}`);
                  }}
                />
              ))
            )}
          </>
        )}

        {/* ── Awaiting you — ember approval cards ── */}
        {(loaded ? approvals.length > 0 : false) && (
          <>
            <SectLabel dotStatus="running">{t("dashboard.awaitingYou")}</SectLabel>
            {approvals.slice(0, 3).map((appr) => (
              <ApprovalCard
                key={appr.id}
                approval={appr}
                onApprove={handleApprove}
                onDeny={handleDeny}
              />
            ))}
          </>
        )}

        {/* ── Workspaces + Activity (hidden when unreachable with no
            cache: the welcome funnel / "Quiet day" would be lies) ── */}
        {!showConnError && (
          <>
            <SectLabel
              action={t("dashboard.viewAll")}
              onAction={() => router.replace("/(tabs)/companies")}
            >
              {t("home.yourCompanies")}
            </SectLabel>
            <GlassCard style={{ marginBottom: 16 }} padding={16}>
              {!loaded ? (
                <View style={{ gap: 8 }}>
                  {[1, 2, 3].map((i) => (
                    <Skeleton key={i} height={56} radius={radii.sm} />
                  ))}
                </View>
              ) : companies.length === 0 ? (
                (() => {
                  const planActive = !!me && PAID_PLANS.has(me.tenant.plan);
                  return (
                    <EmptyState
                      icon="workspaces"
                      title={t("empty.workspaceTitle")}
                      description={t("empty.workspaceDesc")}
                      actionLabel={planActive ? t("empty.openWeb") : t("empty.subscribe")}
                      onAction={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        if (planActive) {
                          openExternalUrl(WEB_DASHBOARD_URL);
                        } else {
                          router.push("/settings/plans");
                        }
                      }}
                      secondaryActionLabel={planActive ? undefined : t("empty.alreadySubscribed")}
                      onSecondaryAction={
                        planActive
                          ? undefined
                          : () => {
                              Haptics.selectionAsync();
                              openExternalUrl(WEB_DASHBOARD_URL);
                            }
                      }
                    />
                  );
                })()
              ) : (
                <View>
                  {companies.slice(0, 4).map((c, i, arr) => (
                    <CompanyRow key={c.id} company={c} isLast={i === arr.length - 1} />
                  ))}
                </View>
              )}
            </GlassCard>

            {/* ── Activity ── */}
            <SectLabel>{t("home.activity")}</SectLabel>
            <GlassCard padding={16}>
              {!loaded ? (
                <View style={{ gap: 6 }}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Skeleton key={i} height={42} radius={8} />
                  ))}
                </View>
              ) : logs.length === 0 ? (
                <EmptyState
                  icon="bolt"
                  title={t("home.quietDay")}
                  description={t("home.noActivity")}
                />
              ) : (
                <View>
                  {logs.map((log, i, arr) => (
                    <ActivityRow key={log.id} log={log} isLast={i === arr.length - 1} />
                  ))}
                </View>
              )}
            </GlassCard>
          </>
        )}
      </ScrollView>
    </View>
  );
}
