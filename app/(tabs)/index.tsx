import { useCallback, useState } from "react";
import {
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
  type Company,
  type FinanceData,
  type HealthData,
  type UsageData,
  type UserMe,
} from "../../lib/api";
import { colors } from "../../lib/theme";
import { currency, percent } from "../../lib/format";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { timeAgo } from "../../lib/timeAgo";
import { useT } from "../../lib/i18n";

const PAID_PLANS = new Set(["CREATOR", "PRO", "BUSINESS", "ENTERPRISE"]);
const WEB_DASHBOARD_URL = "https://braavolabs.com/dashboard";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { MetricCard } from "../../components/MetricCard";
import { GlassCard } from "../../components/GlassCard";
import { CompanyRow } from "../../components/CompanyRow";
import { ActivityRow } from "../../components/ActivityRow";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { SectionHead } from "../../components/SectionHead";
import { Icon } from "../../components/Icon";
import { initials } from "../../lib/format";
import { LinearGradient } from "expo-linear-gradient";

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

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />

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
                borderRadius: 12,
                backgroundColor: "rgba(255,255,255,0.04)",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.06)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <LinearGradient
                colors={["#00d1ff", "#4060ff", "#6d11ad"]}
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
      >
        {/* 2×2 + 1 metric grid */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
          <View style={{ flexBasis: "48%", flexGrow: 1 }}>
            <MetricCard
              icon="workspaces"
              label={t("dashboard.activeCompanies")}
              value={health?.activeCompanies ?? 0}
              subtitle={`of ${companies.length} total`}
              tone="cyan"
              loaded={loaded}
            />
          </View>
          <View style={{ flexBasis: "48%", flexGrow: 1 }}>
            <MetricCard
              icon="play_circle"
              label={t("dashboard.runningPipelines")}
              value={health?.activeRuns ?? 0}
              tone="green"
              live={!!health?.activeRuns}
              subtitle={(health?.activeRuns ?? 0) > 0 ? "Live now" : undefined}
              loaded={loaded}
            />
          </View>
          <View style={{ flexBasis: "48%", flexGrow: 1 }}>
            <MetricCard
              icon="verified_user"
              label={t("dashboard.pendingApprovals")}
              value={health?.pendingApprovals ?? 0}
              tone="amber"
              subtitle={
                (health?.pendingApprovals ?? 0) > 0 ? "Action needed" : undefined
              }
              loaded={loaded}
            />
          </View>
          <View style={{ flexBasis: "48%", flexGrow: 1 }}>
            <MetricCard
              icon="bolt"
              label={t("dashboard.totalRuns")}
              value={usage?.totalRuns ?? 0}
              tone="purple"
              subtitle={usage ? `${percent(usage.successRate)} success` : undefined}
              loaded={loaded}
            />
          </View>
          <View style={{ flexBasis: "100%" }}>
            <MetricCard
              icon="payments"
              label={t("dashboard.spendThisMonth")}
              value={currency(finance?.totalCostUsd ?? 0)}
              tone="cyan"
              subtitle={
                finance?.runCount
                  ? `${currency(finance.avgCostPerRun, 4)} avg / run`
                  : undefined
              }
              loaded={loaded}
            />
          </View>
        </View>

        {/* Pending Approvals banner — pulse glow when count > 0 */}
        {(health?.pendingApprovals ?? 0) > 0 && (
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              router.push("/(tabs)/approvals");
            }}
            style={({ pressed }) => ({
              opacity: pressed ? 0.85 : 1,
              borderRadius: 20,
              backgroundColor: "rgba(251,191,36,0.06)",
              borderWidth: 1,
              borderColor: "rgba(251,191,36,0.30)",
              marginBottom: 16,
              shadowColor: colors.warning,
              shadowOpacity: 0.2,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 0 },
              elevation: 6,
            })}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                padding: 14,
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  backgroundColor: "rgba(251,191,36,0.18)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="verified_user" size={20} color={colors.warning} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: colors.textPrimary,
                    fontFamily: "Inter_600SemiBold",
                  }}
                >
                  {health?.pendingApprovals} approvals waiting
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textMuted,
                    marginTop: 2,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  Awaiting your decision across companies
                </Text>
              </View>
              <View
                style={{
                  backgroundColor: colors.warning,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: 999,
                }}
              >
                <Text
                  style={{
                    color: colors.voidBase,
                    fontSize: 11,
                    fontWeight: "700",
                    fontFamily: "Inter_700Bold",
                  }}
                >
                  {health?.pendingApprovals}
                </Text>
              </View>
              <Icon name="chevron_right" size={20} color={colors.warning} />
            </View>
          </Pressable>
        )}

        {/* Companies */}
        <GlassCard style={{ marginBottom: 16 }} padding={16}>
          <SectionHead
            title={t("home.yourCompanies")}
            action="View all"
            onAction={() => router.push("/(tabs)/companies")}
          />
          {!loaded ? (
            <View style={{ gap: 8 }}>
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} height={56} radius={12} />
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

        {/* Activity */}
        <GlassCard padding={16}>
          <SectionHead title={t("home.activity")} />
          {!loaded ? (
            <View style={{ gap: 6 }}>
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} height={42} radius={8} />
              ))}
            </View>
          ) : logs.length === 0 ? (
            <EmptyState icon="bolt" title={t("home.quietDay")} description={t("home.noActivity")} />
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
