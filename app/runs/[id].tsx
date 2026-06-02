import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type RunDetail } from "../../lib/api";
import { colors } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusPill } from "../../components/StatusPill";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { SectionHead } from "../../components/SectionHead";

// RN has no EventSource; poll while the run is live (web uses SSE).
const LIVE = ["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"];

const inputStyle = {
  backgroundColor: "rgba(255,255,255,0.04)",
  borderWidth: 1,
  borderColor: "rgba(255,255,255,0.08)",
  borderRadius: 12,
  padding: 12,
  color: colors.textPrimary,
  fontFamily: "Inter_400Regular",
  fontSize: 13,
  minHeight: 64,
  textAlignVertical: "top" as const,
  marginBottom: 8,
};

export default function RunDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const token = useAppStore((s) => s.token);

  const [run, setRun] = useState<RunDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [steer, setSteer] = useState("");
  const [steerBusy, setSteerBusy] = useState(false);
  const [steerMsg, setSteerMsg] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerBusy, setAnswerBusy] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    if (!token || !id) return;
    try {
      const r = await api.getRun(token, id);
      setRun(r);
    } catch {
      // ignore — keep last good state
    } finally {
      setLoaded(true);
    }
  }, [token, id]);

  useEffect(() => {
    load();
  }, [load]);

  // Poll every 4s while the run is live; stop on terminal status / unmount.
  useEffect(() => {
    if (!run || !LIVE.includes(run.status)) return;
    pollRef.current = setInterval(load, 4000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [run?.status, load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const isLive = run ? LIVE.includes(run.status) : false;
  const pendingInput = (run?.approvals ?? []).filter(
    (a) => a.type === "INPUT" && a.status === "PENDING",
  );
  const cost = typeof run?.costUsd === "number" ? run.costUsd : null;

  const sendSteer = async () => {
    if (!token || !run || !steer.trim()) return;
    setSteerBusy(true);
    setSteerMsg(null);
    try {
      await api.steerRun(token, run.id, steer.trim());
      setSteer("");
      setSteerMsg("Sent — the agent picks it up on its next turn.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setSteerMsg(e instanceof Error ? e.message : "Failed to send");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setSteerBusy(false);
    }
  };

  const sendAnswer = async (approvalId: string) => {
    if (!token || !run || !answer.trim()) return;
    setAnswerBusy(true);
    try {
      await api.decideApproval(token, approvalId, "APPROVED", answer.trim());
      setAnswer("");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await load();
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setAnswerBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={run?.pipeline?.name ?? "Run"} />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.cyanBright} />
        }
      >
        {!loaded ? (
          <Skeleton height={140} radius={20} />
        ) : !run ? (
          <EmptyState icon="bolt" title="Run not found" />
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
              <StatusPill status={(run.status ?? "pending").toLowerCase()} />
              <Text style={{ fontSize: 12, color: colors.textMuted, fontFamily: "Inter_400Regular" }}>
                {run.steps?.length ?? 0} steps
                {cost != null ? ` · $${cost.toFixed(4)}` : ""}
              </Text>
            </View>

            {/* Run-level error */}
            {run.error ? (
              <GlassCard
                tint="rgba(248,113,113,0.06)"
                borderColor="rgba(248,113,113,0.22)"
                style={{ marginBottom: 12 }}
              >
                <Text style={{ fontSize: 12, color: colors.danger, fontFamily: "Inter_400Regular", lineHeight: 18 }}>
                  {run.error}
                </Text>
              </GlassCard>
            ) : null}

            {/* Agent → human: ask_user question (run paused on INPUT) */}
            {pendingInput.length > 0 ? (
              <GlassCard
                tint="rgba(251,146,60,0.06)"
                borderColor="rgba(251,146,60,0.30)"
                style={{ marginBottom: 12 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <Icon name="contact_support" size={16} color="#fb923c" />
                  <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fb923c" }}>
                    The agent needs your input
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textPrimary,
                    marginBottom: 8,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 19,
                  }}
                >
                  {pendingInput[0].description}
                </Text>
                <TextInput
                  value={answer}
                  onChangeText={setAnswer}
                  placeholder="Type your answer…"
                  placeholderTextColor={colors.textMuted}
                  multiline
                  style={inputStyle}
                />
                <Button onPress={() => sendAnswer(pendingInput[0].id)} loading={answerBusy} icon="send" fullWidth>
                  Send answer
                </Button>
              </GlassCard>
            ) : null}

            {/* Steer this run (mid-run guidance) */}
            {isLive ? (
              <GlassCard borderColor="rgba(0,209,255,0.18)" style={{ marginBottom: 12 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <Icon name="alt_route" size={16} color={colors.cyanBright} />
                  <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                    Steer this run
                  </Text>
                </View>
                <TextInput
                  value={steer}
                  onChangeText={setSteer}
                  placeholder="Redirect the agent mid-run…"
                  placeholderTextColor={colors.textMuted}
                  multiline
                  style={inputStyle}
                />
                {steerMsg ? (
                  <Text
                    style={{
                      fontSize: 11,
                      color: steerMsg.startsWith("Sent") ? colors.success : colors.danger,
                      marginBottom: 8,
                      fontFamily: "Inter_400Regular",
                    }}
                  >
                    {steerMsg}
                  </Text>
                ) : null}
                <Button onPress={sendSteer} loading={steerBusy} icon="send" fullWidth>
                  Send steering
                </Button>
              </GlassCard>
            ) : null}

            {/* Steps */}
            <SectionHead title="Steps" />
            <GlassCard padding={0}>
              {(run.steps ?? []).length === 0 ? (
                <EmptyState icon="account_tree" title="No steps yet" />
              ) : (
                (run.steps ?? []).map((s, idx) => (
                  <View
                    key={s.id ?? idx}
                    style={{
                      padding: 14,
                      borderTopWidth: idx === 0 ? 0 : 1,
                      borderTopColor: "rgba(255,255,255,0.06)",
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
                      <StatusPill status={(s.status ?? "pending").toLowerCase()} />
                      <Text
                        style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: colors.textPrimary, flex: 1 }}
                        numberOfLines={1}
                      >
                        {s.name}
                      </Text>
                    </View>
                    {s.reasoning ? (
                      <Text
                        style={{
                          fontSize: 12,
                          color: colors.textSecondary,
                          fontFamily: "Inter_400Regular",
                          lineHeight: 18,
                        }}
                      >
                        {s.reasoning}
                      </Text>
                    ) : null}
                    {(s.toolCalls ?? []).length > 0 ? (
                      <Text
                        style={{
                          fontSize: 11,
                          color: colors.textMuted,
                          marginTop: 4,
                          fontFamily: "Inter_400Regular",
                        }}
                      >
                        {s.toolCalls!.length} tool call{s.toolCalls!.length === 1 ? "" : "s"}
                      </Text>
                    ) : null}
                  </View>
                ))
              )}
            </GlassCard>
          </>
        )}
      </ScrollView>
    </View>
  );
}
