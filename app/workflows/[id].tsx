import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Pipeline } from "../../lib/api";
import { colors } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusPill } from "../../components/StatusPill";
import { StepRow } from "../../components/StepRow";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { SectionHead } from "../../components/SectionHead";
import { useT } from "../../lib/i18n";

export default function WorkflowDetail() {
  const t = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  const [pipeline, setPipeline] = useState<Pipeline | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !id) return;
    try {
      const p = await api.getPipeline(token, id);
      setPipeline(p);
    } catch {
      // ignore
    } finally {
      setLoaded(true);
    }
  }, [token, id]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const handleRun = async () => {
    if (!token || !id) return;
    setRunning(true);
    setFeedback(null);
    try {
      const run = await api.triggerRun(token, id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (run?.id) {
        router.push(`/runs/${run.id}`);
      } else {
        setFeedback("Run started — watch progress on the dashboard.");
      }
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setFeedback(e instanceof Error ? e.message : "Failed to start run");
    } finally {
      setRunning(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader
        title={pipeline?.name ?? "Workflow"}
        trailing={
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="more_horiz" size={22} color={colors.textSecondary} />
          </View>
        }
      />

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
        {!loaded ? (
          <Skeleton height={140} radius={20} />
        ) : !pipeline ? (
          <EmptyState icon="account_tree" title={t("workflows.notFound")} />
        ) : (
          <>
            {/* Status row */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 4,
                paddingBottom: 16,
              }}
            >
              <StatusPill status={pipeline.status?.toLowerCase() ?? "draft"} />
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textMuted,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {pipeline.steps?.length ?? 0} steps
              </Text>
            </View>

            {/* Description */}
            {pipeline.description && (
              <GlassCard style={{ marginBottom: 12 }}>
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textSecondary,
                    lineHeight: 20,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {pipeline.description}
                </Text>
              </GlassCard>
            )}

            <Button
              onPress={handleRun}
              loading={running}
              icon="play_arrow"
              fullWidth
              style={{ marginBottom: 16 }}
            >
              Run pipeline
            </Button>

            {feedback && (
              <GlassCard
                tint="rgba(52,211,153,0.06)"
                borderColor="rgba(52,211,153,0.20)"
                padding={12}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 16,
                }}
              >
                <Icon name="check_circle" size={18} color={colors.success} />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 12,
                    color: colors.textSecondary,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {feedback}
                </Text>
              </GlassCard>
            )}

            <SectionHead title={t("workflows.steps")} />
            <GlassCard padding={0}>
              {(pipeline.steps ?? []).length === 0 ? (
                <EmptyState icon="account_tree" title={t("workflows.noSteps")} />
              ) : (
                pipeline.steps.map((step: any, idx: number, arr: any[]) => (
                  <StepRow
                    key={idx}
                    step={{
                      name: step.name ?? step.tool ?? `Step ${idx + 1}`,
                      description: step.description,
                      status:
                        idx < (arr.length - 2)
                          ? "completed"
                          : idx === arr.length - 2
                          ? "running"
                          : "pending",
                    }}
                    index={idx}
                    isLast={idx === arr.length - 1}
                  />
                ))
              )}
            </GlassCard>
          </>
        )}
      </ScrollView>
    </View>
  );
}
