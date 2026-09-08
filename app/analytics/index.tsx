import { AnimatedView } from "../../components/NativeAnimated";
import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import Svg, {
  Defs,
  LinearGradient as SvgLinearGradient,
  Path,
  Stop,
} from "react-native-svg";
import { useAppStore } from "../../lib/store";
import { api, type Run } from "../../lib/api";

import { compactNumber, currency, percent, initials } from "../../lib/format";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { SparkLine } from "../../components/SparkLine";
import { SectionHead } from "../../components/SectionHead";
import { LinearGradient } from "expo-linear-gradient";
import { useT } from "../../lib/i18n";

interface AgentPerf {
  agentId: string;
  agentName: string;
  role: string;
  companyName: string;
  totalRuns: number;
  successRate: number;
  totalCostUsd: number;
  avgDurationMs: number;
}

// ---------------------------------------------------------------------------
// KPI card — compact 2-col metric tile (runs / spend)
// ---------------------------------------------------------------------------
function KpiCard({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <GlassCard style={{ flex: 1, padding: 14 }}>
      <Text
        style={{
          fontFamily: "Inter_600SemiBold",
          fontSize: 9.5,
          letterSpacing: 0,
          textTransform: "uppercase",
          color: colors.textFaint,
          marginBottom: 6,
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontWeight: "600",
          fontSize: 26,
          color: colors.textPrimary,
          lineHeight: 26,
        }}
      >
        {value}
      </Text>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Animated bar row — label + track + arc→plasma fill + value
// ---------------------------------------------------------------------------
function AgentBar({
  label,
  value,
  maxValue,
  animate,
}: {
  label: string;
  value: number;
  maxValue: number;
  animate: boolean;
}) {
  const { colors } = useTheme();
  const anim = useRef(new Animated.Value(0)).current;
  const pct = maxValue > 0 ? value / maxValue : 0;
  const [trackWidth, setTrackWidth] = useState(0);

  useEffect(() => {
    if (!animate || trackWidth === 0) return;
    Animated.timing(anim, {
      toValue: pct,
      duration: 900,
      useNativeDriver: false,
    }).start();
  }, [animate, pct, trackWidth, anim]);

  const barWidth = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, trackWidth],
  });

  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
    >
      {/* label — mono, fixed width */}
      <Text
        numberOfLines={1}
        style={{
          fontFamily: "Inter_400Regular",
          fontSize: 11,
          color: colors.textSecondary,
          width: 96,
          flexShrink: 0,
        }}
      >
        {label}
      </Text>

      {/* track */}
      <View
        style={{
          flex: 1,
          height: 7,
          borderRadius: 4,
          backgroundColor: colors.voidSurface,
          overflow: "hidden",
        }}
        onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
      >
        {/* gradient fill via absolute overlay so LinearGradient stays static */}
        <LinearGradient
          colors={[colors.primary, colors.secondary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        {/* mask: animated white overlay from right hides gradient */}
        <AnimatedView
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            width: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [trackWidth, 0],
            }),
            backgroundColor: colors.voidSurface,
          }}
        />
      </View>

      {/* value */}
      <Text
        style={{
          fontFamily: "Inter_400Regular",
          fontSize: 11,
          color: colors.textFaint,
          width: 30,
          textAlign: "right",
        }}
      >
        {value}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Stat chip (inside agent card)
// ---------------------------------------------------------------------------
function Stat({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
      <Text
        style={{
          fontSize: 11,
          color: colors.textSecondary,
          fontWeight: "600",
          fontFamily: "Inter_600SemiBold",
        }}
      >
        {value}
      </Text>
      <Text
        style={{
          fontSize: 11,
          color: colors.textMuted,
          fontFamily: "Inter_400Regular",
        }}
      >
        {label}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
export default function AnalyticsScreen() {
  const { colors, gradients } = useTheme();
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [agents, setAgents] = useState<AgentPerf[]>([]);
  const [tools, setTools] = useState<Array<{ toolName: string; count: number }>>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [totalSpend, setTotalSpend] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [barsVisible, setBarsVisible] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    await Promise.all([
      api
        .agentPerformance(token)
        .then((data) => {
          setAgents(data.agents ?? []);
          setTools(data.toolDistribution ?? []);
        })
        .catch(() => {}),
      api
        .listRuns(token, 30, 0)
        .then((d) => setRuns(d.runs ?? []))
        .catch(() => {}),
      api
        .finance(token)
        .then((f) => setTotalSpend(f.totalCostUsd ?? 0))
        .catch(() => {}),
    ]);
    setLoaded(true);
    // Trigger bar animations ~150ms after data arrives (matches mock behaviour)
    setTimeout(() => setBarsVisible(true), 150);
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    setBarsVisible(false);
    await load();
    setRefreshing(false);
  }, [load]);

  const costSeries = [...runs]
    .reverse()
    .map((r) => Number(r.costUsd ?? 0))
    .filter((v) => Number.isFinite(v));

  const totalRuns = runs.length;

  // Top agents list (sorted by run count, cap at 4 for the bar chart)
  const topAgents = [...agents]
    .sort((a, b) => b.totalRuns - a.totalRuns)
    .slice(0, 4);
  const maxRuns = topAgents[0]?.totalRuns ?? 1;

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader
        title={
          <View>
            <Text
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
                fontSize: 20,
                color: colors.textPrimary,
                letterSpacing: 0,
              }}
            >
              {t("more.analytics")}
            </Text>
            <Text
              style={{
                fontFamily: "Inter_400Regular",
                fontSize: 11,
                color: colors.textFaint,
                marginTop: 1,
              }}
            >
              {t("analytics.last30Runs")}
            </Text>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {/* ── 2-col KPI row ── */}
        <View
          style={{
            flexDirection: "row",
            gap: 10,
            marginBottom: 14,
          }}
        >
          <KpiCard label={t("workflows.runs")} value={compactNumber(totalRuns)} />
          <KpiCard label={t("workflows.spend")} value={currency(totalSpend, 1)} />
        </View>

        {/* ── Spend trend card ── */}
        <GlassCard style={{ marginBottom: 12 }}>
          {/* label row */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 4,
            }}
          >
            <Text
              style={{
                fontFamily: "Inter_600SemiBold",
                fontSize: 10,
                letterSpacing: 0,
                textTransform: "uppercase",
                color: colors.textFaint,
              }}
            >
              {t("analytics.spendTrend")}
            </Text>
          </View>

          {/* hero spend value */}
          <Text
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
              fontSize: 30,
              color: colors.textPrimary,
              letterSpacing: 0,
              marginBottom: 10,
            }}
          >
            {currency(totalSpend, 2)}
          </Text>

          {/* sparkline — arc-bright stroke, arc area fill */}
          <View style={{ height: 30 }}>
            {!loaded ? (
              <Skeleton height={30} radius={4} />
            ) : costSeries.length < 2 ? (
              <Text
                style={{
                  color: colors.textFaint,
                  fontSize: 11,
                  fontFamily: "Inter_400Regular",
                  lineHeight: 30,
                }}
              >
                {t("analytics.needTwoRuns")}
              </Text>
            ) : (
              <SparkLine
                data={costSeries}
                height={30}
                color={colors.cyanBright}
                area
              />
            )}
          </View>
        </GlassCard>

        {/* ── Top agents bar chart ── */}
        <GlassCard style={{ marginBottom: 16 }}>
          <Text
            style={{
              fontFamily: "Inter_600SemiBold",
              fontSize: 10,
              letterSpacing: 0,
              textTransform: "uppercase",
              color: colors.textFaint,
              marginBottom: 12,
            }}
          >
            {t("analytics.topAgents")}
          </Text>

          {!loaded ? (
            <View style={{ gap: 10 }}>
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} height={16} radius={4} />
              ))}
            </View>
          ) : topAgents.length === 0 ? (
            <EmptyState icon="person" title={t("analytics.noAgentData")} />
          ) : (
            <View style={{ gap: 10 }}>
              {topAgents.map((a) => (
                <AgentBar
                  key={a.agentId}
                  label={a.agentName}
                  value={a.totalRuns}
                  maxValue={maxRuns}
                  animate={barsVisible}
                />
              ))}
            </View>
          )}
        </GlassCard>

        {/* ── Per-agent detail cards ── */}
        <SectionHead title={t("analytics.agents")} />
        {!loaded ? (
          <View style={{ gap: 10 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={88} radius={20} />
            ))}
          </View>
        ) : agents.length === 0 ? (
          <GlassCard>
            <EmptyState icon="person" title={t("analytics.noAgentData")} />
          </GlassCard>
        ) : (
          <View style={{ gap: 10, marginBottom: 16 }}>
            {agents.map((a, i) => (
              <GlassCard key={a.agentId}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    marginBottom: 10,
                  }}
                >
                  <LinearGradient
                    colors={[
                      gradients.brand[0],
                      gradients.brand[1],
                      gradients.brand[2],
                    ]}
                    start={{ x: i * 0.1, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 11,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        color: colors.voidDeepest,
                        fontSize: 13,
                        fontFamily: "SpaceGrotesk_700Bold",
                        fontWeight: "700",
                      }}
                    >
                      {initials(a.agentName)}
                    </Text>
                  </LinearGradient>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 14,
                        fontWeight: "600",
                        color: colors.textPrimary,
                        fontFamily: "Inter_600SemiBold",
                      }}
                    >
                      {a.agentName}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        color: colors.textMuted,
                        marginTop: 2,
                        fontFamily: "Inter_400Regular",
                      }}
                    >
                      {a.role} · {a.companyName}
                    </Text>
                  </View>
                  {/* success rate — arc colour = "ok" in FORGE */}
                  <Text
                    style={{
                      fontSize: 22,
                      color: colors.cobaltGlow,
                      fontFamily: "SpaceGrotesk_700Bold",
                      fontWeight: "700",
                      letterSpacing: 0,
                    }}
                  >
                    {percent(a.successRate)}
                  </Text>
                </View>
                <View
                  style={{
                    flexDirection: "row",
                    gap: 14,
                    flexWrap: "wrap",
                  }}
                >
                  <Stat label={t("analytics.statRuns")} value={String(a.totalRuns)} />
                  <Stat label={t("analytics.statSpend")} value={currency(a.totalCostUsd, 2)} />
                  <Stat
                    label={t("analytics.statAvg")}
                    value={`${(a.avgDurationMs / 1000).toFixed(1)}s`}
                  />
                </View>
              </GlassCard>
            ))}
          </View>
        )}

        {/* ── Tool usage (preserved) ── */}
        <SectionHead title={t("analytics.toolUsage")} />
        {tools.length === 0 ? (
          <GlassCard>
            <EmptyState icon="bolt" title={t("analytics.noToolCalls")} />
          </GlassCard>
        ) : (
          <GlassCard>
            <View style={{ gap: 10 }}>
              {tools.slice(0, 8).map((t, idx) => {
                const maxCount = tools[0]?.count ?? 1;
                return (
                  <AgentBar
                    key={t.toolName}
                    label={t.toolName}
                    value={t.count}
                    maxValue={maxCount}
                    animate={barsVisible}
                  />
                );
              })}
            </View>
          </GlassCard>
        )}
      </ScrollView>
    </View>
  );
}
