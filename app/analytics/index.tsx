import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Run } from "../../lib/api";
import { colors, gradients } from "../../lib/theme";
import { compactNumber, currency, percent, initials } from "../../lib/format";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Pill } from "../../components/Pill";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { BarChart } from "../../components/BarChart";
import { SparkLine } from "../../components/SparkLine";
import { SectionHead } from "../../components/SectionHead";
import { LinearGradient } from "expo-linear-gradient";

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

export default function AnalyticsScreen() {
  const token = useAppStore((s) => s.token);

  const [agents, setAgents] = useState<AgentPerf[]>([]);
  const [tools, setTools] = useState<Array<{ toolName: string; count: number }>>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [totalSpend, setTotalSpend] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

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
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const costSeries = [...runs]
    .reverse()
    .map((r) => Number(r.costUsd ?? 0))
    .filter((v) => Number.isFinite(v));

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title="Analytics" />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {/* Spend trend hero card */}
        <GlassCard style={{ marginBottom: 16 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              justifyContent: "space-between",
              marginBottom: 8,
            }}
          >
            <View>
              <Text
                style={{
                  fontSize: 11,
                  color: colors.textMuted,
                  textTransform: "uppercase",
                  letterSpacing: 0.6,
                  fontWeight: "600",
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                Spend trend · last {runs.length} runs
              </Text>
              <Text
                style={{
                  fontSize: 30,
                  marginTop: 6,
                  color: colors.textPrimary,
                  fontFamily: "SpaceGrotesk_700Bold",
                  fontWeight: "700",
                  letterSpacing: -0.5,
                }}
              >
                {currency(totalSpend, 2)}
              </Text>
            </View>
            <Pill
              tone="green"
              leading={<Icon name="trending_up" size={12} color={colors.success} />}
            >
              live
            </Pill>
          </View>
          {!loaded ? (
            <Skeleton height={56} radius={8} />
          ) : costSeries.length < 2 ? (
            <View style={{ height: 56, justifyContent: "center" }}>
              <Text
                style={{
                  color: colors.textFaint,
                  fontSize: 11,
                  fontFamily: "Inter_400Regular",
                }}
              >
                Need at least 2 runs to plot a trend
              </Text>
            </View>
          ) : (
            <SparkLine data={costSeries} height={70} />
          )}
        </GlassCard>

        <SectionHead title="Agents" />
        {!loaded ? (
          <View style={{ gap: 10 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={88} radius={20} />
            ))}
          </View>
        ) : agents.length === 0 ? (
          <GlassCard>
            <EmptyState icon="person" title="No agent data yet" />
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
                  <Text
                    style={{
                      fontSize: 22,
                      color: colors.success,
                      fontFamily: "SpaceGrotesk_700Bold",
                      fontWeight: "700",
                      letterSpacing: -0.5,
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
                  <Stat label="runs" value={String(a.totalRuns)} />
                  <Stat label="spend" value={currency(a.totalCostUsd, 2)} />
                  <Stat
                    label="avg"
                    value={`${(a.avgDurationMs / 1000).toFixed(1)}s`}
                  />
                </View>
              </GlassCard>
            ))}
          </View>
        )}

        <SectionHead title="Tool usage" />
        {tools.length === 0 ? (
          <GlassCard>
            <EmptyState icon="bolt" title="No tool calls yet" />
          </GlassCard>
        ) : (
          <GlassCard>
            <BarChart
              data={tools.map((t) => ({
                label: t.toolName,
                value: t.count,
              }))}
            />
          </GlassCard>
        )}
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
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
