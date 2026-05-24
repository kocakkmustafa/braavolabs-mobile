import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Pipeline, type Run } from "../../lib/api";
import { colors } from "../../lib/theme";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { currency, percent } from "../../lib/format";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { PipelineRow } from "../../components/PipelineRow";
import { RunRow } from "../../components/RunRow";
import { Skeleton } from "../../components/Skeleton";
import { SectionHead } from "../../components/SectionHead";
import { EmptyState } from "../../components/EmptyState";
import { useT } from "../../lib/i18n";

export default function WorkflowsScreen() {
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [stats, setStats] = useState<{
    totalRuns: number;
    successRate: number;
    cost: number;
  }>({ totalRuns: 0, successRate: 0, cost: 0 });
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    await Promise.all([
      api.listPipelines(token).then(setPipelines).catch(() => {}),
      api
        .listRuns(token, 25, 0)
        .then((d) => setRuns(d.runs ?? []))
        .catch(() => {}),
      Promise.all([
        api.usage(token).catch(() => null),
        api.finance(token).catch(() => null),
      ]).then(([usage, finance]) => {
        setStats({
          totalRuns: usage?.totalRuns ?? 0,
          successRate: usage?.successRate ?? 0,
          cost: finance?.totalCostUsd ?? 0,
        });
      }),
    ]);
    setLoaded(true);
  }, [token]);

  useFocusPoll(load, { intervalMs: 12000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const runningCount = pipelines.filter(
    (p) => p.status?.toUpperCase() === "RUNNING" || p.status?.toUpperCase() === "ACTIVE",
  ).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <Header
        title={t("nav.workflowsTitle")}
        subtitle={`${runningCount} running · ${stats.totalRuns} total runs`}
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {/* 3-up tiny stats */}
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 16 }}>
          <Stat value={String(stats.totalRuns)} label={t("workflows.runs")} />
          <Stat value={percent(stats.successRate)} label={t("workflows.success")} color={colors.success} />
          <Stat value={currency(stats.cost)} label={t("workflows.spend")} />
        </View>

        <SectionHead title={t("workflows.pipelines")} />
        <GlassCard style={{ marginBottom: 16 }} padding={16}>
          {!loaded ? (
            <View style={{ gap: 8 }}>
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} height={56} radius={12} />
              ))}
            </View>
          ) : pipelines.length === 0 ? (
            <EmptyState icon="account_tree" title={t("workflows.noPipelines")} />
          ) : (
            <View>
              {pipelines.map((p, i) => (
                <PipelineRow
                  key={p.id}
                  pipeline={p}
                  isLast={i === pipelines.length - 1}
                />
              ))}
            </View>
          )}
        </GlassCard>

        <SectionHead title={t("workflows.recentRuns")} action={t("workflows.seeAll")} />
        <GlassCard padding={0}>
          {!loaded ? (
            <View style={{ gap: 6, padding: 14 }}>
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} height={48} radius={8} />
              ))}
            </View>
          ) : runs.length === 0 ? (
            <EmptyState icon="bolt" title={t("workflows.noRuns")} />
          ) : (
            <View>
              {runs.slice(0, 8).map((r, i, arr) => (
                <RunRow key={r.id} run={r} isLast={i === arr.length - 1} />
              ))}
            </View>
          )}
        </GlassCard>
      </ScrollView>
    </View>
  );
}

function Stat({
  value,
  label,
  color,
}: {
  value: string;
  label: string;
  color?: string;
}) {
  return (
    <GlassCard padding={12} style={{ flex: 1 }}>
      <Text
        style={{
          fontSize: 22,
          color: color ?? colors.textPrimary,
          fontFamily: "SpaceGrotesk_700Bold",
          fontWeight: "700",
          letterSpacing: -0.5,
        }}
      >
        {value}
      </Text>
      <Text
        style={{
          fontSize: 10,
          color: colors.textMuted,
          marginTop: 2,
          textTransform: "uppercase",
          letterSpacing: 0.6,
          fontFamily: "Inter_600SemiBold",
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </GlassCard>
  );
}
