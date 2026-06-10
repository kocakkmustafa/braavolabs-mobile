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
import { colors, radii } from "../../lib/theme";
import { currency } from "../../lib/format";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { timeAgo } from "../../lib/timeAgo";
import { useT } from "../../lib/i18n";
import { LinearGradient } from "expo-linear-gradient";

const PAID_PLANS = new Set(["CREATOR", "PRO", "BUSINESS", "ENTERPRISE"]);
const WEB_DASHBOARD_URL = "https://braavolabs.com/login";

import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { CompanyRow } from "../../components/CompanyRow";
import { ActivityRow } from "../../components/ActivityRow";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { StatusDot } from "../../components/StatusDot";
import { Button } from "../../components/Button";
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
            fontFamily: "SpaceGrotesk_700Bold",
            fontSize: 9.5,
            letterSpacing: 0.9,
            textTransform: "uppercase",
            color: colors.textFaint,
          }}
          numberOfLines={1}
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
        {approval.reason || "Approval required"}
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
            Approve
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
            Deny
          </Button>
        </View>
      </View>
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
  const [refreshing, setRefreshing] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!token) return;
    await Promise.all([
      api.health(token).then(setHealth).catch(() => {}),
      api.usage(token).then(setUsage).catch(() => {}),
      api.finance(token).then(setFinance).catch(() => {}),
      api.listCompanies(token).then(setCompanies).catch(() => {}),
      api
        .activityLog(token, 10, 0)
        .then((d) => setLogs(d.logs ?? []))
        .catch(() => {}),
      api.me(token).then(setMe).catch(() => {}),
      api
        .listRuns(token, 10, 0)
        .then((d) => setLiveRuns((d.runs ?? []).filter((r) => r.status === "RUNNING").slice(0, 5)))
        .catch(() => {}),
      api
        .listApprovals(token, "PENDING")
        .then((list) => setApprovals(list ?? []))
        .catch(() => {}),
    ]);
    setLoaded(true);
  }, [token]);

  const { lastUpdated } = useFocusPoll(fetchAll, { intervalMs: 15000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await fetchAll();
    setRefreshing(false);
  }, [fetchAll]);

  const handleApprove = useCallback(
    async (id: string) => {
      if (!token) return;
      try {
        await api.decideApproval(token, id, "APPROVED");
        setApprovals((prev) => prev.filter((a) => a.id !== id));
      } catch (e) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert("Error", e instanceof Error ? e.message : "Failed to decide");
      }
    },
    [token],
  );

  const handleDeny = useCallback(
    async (id: string) => {
      if (!token) return;
      try {
        await api.decideApproval(token, id, "REJECTED");
        setApprovals((prev) => prev.filter((a) => a.id !== id));
      } catch (e) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert("Error", e instanceof Error ? e.message : "Failed to decide");
      }
    },
    [token],
  );

  // Greeting line matching mock: "X runs streaming · Y approvals waiting"
  const greetParts: string[] = [];
  const activeRunCount = health?.activeRuns ?? 0;
  const pendingCount = health?.pendingApprovals ?? 0;
  if (activeRunCount > 0)
    greetParts.push(`${activeRunCount} run${activeRunCount !== 1 ? "s" : ""} streaming`);
  if (pendingCount > 0)
    greetParts.push(`${pendingCount} approval${pendingCount !== 1 ? "s" : ""} waiting`);
  const greetLine =
    greetParts.length > 0 ? greetParts.join(" · ") : (lastUpdated ? `Updated ${timeAgo(lastUpdated.toISOString())}` : "Syncing…");

  // Spend display — show $Xk format matching mock's "$2.4k/4k" style
  const spendValue = finance?.totalCostUsd ?? 0;
  const spendDisplay =
    spendValue >= 1000
      ? `$${(spendValue / 1000).toFixed(1)}k`
      : currency(spendValue, 0);
  // Warn if spend is non-trivial (> $200 threshold as a proxy for the "warn ember" state)
  const spendWarn = spendValue > 200;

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
            ? `Live · updated ${timeAgo(lastUpdated.toISOString())}`
            : "Live · syncing…"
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
          paddingBottom: 120,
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
        {/* ── Greeting status line (mono, dim) ── */}
        {loaded && (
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

        {/* ── 2-col KPI grid ── */}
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
              label="Active runs"
              value={health?.activeRuns ?? 0}
              dotStatus="running"
              loaded={loaded}
            />
          </View>
          {/* Spend — warn with ember value if above threshold */}
          <View style={{ flexBasis: "48%", flexGrow: 1 }}>
            <KpiTile
              label="Spend"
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
              label="Connected"
              value={companies.length}
              dotStatus="ok"
              loaded={loaded}
            />
          </View>
        </View>

        {/* ── Live runs section ── */}
        {(loaded ? liveRuns.length > 0 : true) && (
          <>
            <SectLabel
              dotStatus="running"
              action="view →"
              onAction={() => {
                Haptics.selectionAsync();
                router.push("/(tabs)/companies");
              }}
            >
              Live runs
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
            <SectLabel dotStatus="running">Awaiting you</SectLabel>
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

        {/* ── Workspaces ── */}
        <SectLabel
          action="View all"
          onAction={() => router.push("/(tabs)/companies")}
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
      </ScrollView>
    </View>
  );
}
