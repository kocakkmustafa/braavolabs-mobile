import { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useAppStore } from "../../lib/store";
import { api, type RunDetail, type RunStepDetail } from "../../lib/api";
import { colors, radii, statusStyles } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { ReportOutputRow } from "../../components/ReportOutput";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusDot } from "../../components/StatusDot";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";

// RN has no EventSource; poll while the run is live (web uses SSE).
const LIVE = ["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"];

// ─── Step node colours ────────────────────────────────────────────────────────
function nodeColor(status: string): string {
  const s = (status ?? "").toUpperCase();
  if (s === "RUNNING") return colors.purpleBright; // ember
  if (s === "COMPLETED" || s === "OK" || s === "DONE") return colors.cobaltGlow; // arc
  if (s === "FAILED" || s === "ERROR") return colors.danger; // molten
  return colors.steelHighlight; // idle
}

// ─── Sub-components ───────────────────────────────────────────────────────────

/** Left-rail dot + gradient connector for a step node in the stream. */
function NodeRail({
  status,
  isLast,
}: {
  status: string;
  isLast: boolean;
}) {
  const col = nodeColor(status);
  const isRunning = (status ?? "").toUpperCase() === "RUNNING";
  return (
    <View style={{ width: 22, alignItems: "center" }}>
      {/* Node dot */}
      <View
        style={{
          width: 13,
          height: 13,
          borderRadius: 999,
          backgroundColor: colors.voidSurface,
          borderWidth: 2,
          borderColor: col,
          marginTop: 14,
          shadowColor: col,
          shadowOpacity: isRunning ? 0.7 : 0.4,
          shadowRadius: isRunning ? 10 : 8,
          shadowOffset: { width: 0, height: 0 },
          elevation: isRunning ? 6 : 4,
          flexShrink: 0,
        }}
      />
      {/* Gradient connector line */}
      {!isLast && (
        <LinearGradient
          colors={[col, "rgba(59,130,246,0.15)"]}
          style={{ flex: 1, width: 2, marginTop: 3 }}
        />
      )}
    </View>
  );
}

/** Tool-call chip — mono style from the mock. */
function ToolChip({ toolName }: { toolName: string }) {
  return (
    <View
      style={{
        backgroundColor: colors.voidSurface,
        borderWidth: 1,
        borderColor: colors.glassBorder,
        borderRadius: 8,
        paddingVertical: 7,
        paddingHorizontal: 9,
        alignSelf: "flex-start",
        marginTop: 4,
        marginRight: 6,
      }}
    >
      <Text
        style={{
          fontFamily: "SpaceMono_400Regular",
          fontSize: 10.5,
          color: colors.textSecondary,
        }}
      >
        {toolName}
      </Text>
    </View>
  );
}

/** Single step node card (steel card + left rail). */
function StepNode({
  step,
  isLast,
}: {
  step: RunStepDetail;
  isLast: boolean;
}) {
  const statusUp = (step.status ?? "").toUpperCase();
  const isRunning = statusUp === "RUNNING";
  const who = `step ${step.stepIndex + 1}`;

  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <NodeRail status={step.status} isLast={isLast} />

      <View style={{ flex: 1, paddingBottom: 12 }}>
        <GlassCard
          tint={isRunning ? "rgba(255,122,26,0.06)" : "rgba(20,23,31,0.72)"}
          borderColor={isRunning ? "rgba(255,122,26,0.35)" : colors.glassBorder}
          padding={12}
        >
          {/* Who — arc-bright mono */}
          <Text
            style={{
              fontFamily: "SpaceMono_400Regular",
              fontSize: 10.5,
              color: colors.cyanBright,
              marginBottom: 2,
            }}
          >
            {who} · {step.name}
          </Text>

          {/* Reasoning text */}
          {step.reasoning ? (
            <Text
              style={{
                fontSize: 13,
                color: colors.textPrimary,
                fontFamily: "Inter_400Regular",
                lineHeight: 19,
                marginTop: 5,
              }}
            >
              {step.reasoning}
            </Text>
          ) : null}

          {/* Tool-call chips */}
          {(step.toolCalls ?? []).length > 0 ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                marginTop: 6,
              }}
            >
              {(step.toolCalls ?? []).map((tc) => (
                <ToolChip key={tc.id} toolName={tc.toolName} />
              ))}
            </View>
          ) : null}
        </GlassCard>
      </View>
    </View>
  );
}

/** Steer composer — sticky bottom bar mirroring .msteer from the mock. */
function SteerComposer({
  value,
  onChange,
  onSend,
  busy,
  feedback,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  feedback: string | null;
}) {
  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingBottom: 20,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: colors.steelHighlight,
        backgroundColor: colors.voidBase,
      }}
    >
      {feedback ? (
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 11,
            color: feedback.startsWith("Sent") ? colors.success : colors.danger,
            marginBottom: 6,
            paddingHorizontal: 4,
          }}
        >
          {feedback}
        </Text>
      ) : null}

      {/* Composer pill */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: "#171b24",
          borderWidth: 1,
          borderColor: colors.steelHighlight,
          borderRadius: 16,
          paddingHorizontal: 14,
          paddingVertical: 9,
          shadowColor: "#000",
          shadowOpacity: 0.5,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: 8 },
          elevation: 12,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder="Steer the next turn…"
          placeholderTextColor={colors.textFaint}
          style={{
            flex: 1,
            color: colors.textPrimary,
            fontFamily: "Inter_400Regular",
            fontSize: 13.5,
            paddingVertical: 0,
          }}
          multiline={false}
          returnKeyType="send"
          onSubmitEditing={onSend}
        />

        {/* Arc ↑ send button */}
        <Pressable
          onPress={onSend}
          disabled={busy || !value.trim()}
          style={({ pressed }) => ({
            opacity: !value.trim() || busy ? 0.4 : pressed ? 0.8 : 1,
            transform: [{ scale: pressed ? 0.95 : 1 }],
          })}
          accessibilityLabel="Send steering"
        >
          <LinearGradient
            colors={[colors.cyanBright, colors.cobaltGlow, colors.cobaltDeep]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              width: 38,
              height: 38,
              borderRadius: 11,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: "#fff",
                fontSize: 15,
                lineHeight: 18,
                fontFamily: "Inter_600SemiBold",
              }}
            >
              ↑
            </Text>
          </LinearGradient>
        </Pressable>
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function RunDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const token = useAppStore((s) => s.token);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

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
  const isRunning = run?.status === "RUNNING";
  const pendingInput = (run?.approvals ?? []).filter(
    (a) => a.type === "INPUT" && a.status === "PENDING",
  );
  const cost = typeof run?.costUsd === "number" ? run.costUsd : null;

  const sendSteer = async () => {
    if (!token || !run || !steer.trim()) return;
    if (aiConsentAt === null) {
      setConsentSheetVisible(true);
      return;
    }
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

  // ── Header sub-row: running ember dot + run id ──
  const runIdShort = run ? `run_${run.id.slice(0, 6)}` : "";
  const headerSubRow = run ? (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}
    >
      {isRunning && (
        <StatusDot status="running" size={6} ping={isRunning} />
      )}
      <Text
        style={{
          fontFamily: "SpaceMono_400Regular",
          fontSize: 11,
          color: colors.textFaint,
          letterSpacing: 0.1,
        }}
      >
        {isRunning ? "running · " : ""}
        {runIdShort}
        {cost != null ? ` · $${cost.toFixed(4)}` : ""}
      </Text>
    </View>
  ) : null;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.voidBase }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={0}
    >
      <MeshBackground />

      {/* Header — title + running sub-row */}
      <BackHeader
        title={
          <View>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
                fontSize: 20,
                color: colors.textPrimary,
                letterSpacing: -0.4,
              }}
            >
              {run?.pipeline?.name ?? "Run"}
            </Text>
            {headerSubRow}
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: isLive ? 16 : 40,
        }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cobaltGlow}
          />
        }
      >
        {!loaded ? (
          <>
            <Skeleton height={56} radius={radii.md} style={{ marginBottom: 10 }} />
            <Skeleton height={100} radius={radii.md} style={{ marginBottom: 10 }} />
            <Skeleton height={100} radius={radii.md} />
          </>
        ) : !run ? (
          <EmptyState icon="bolt" title="Run not found" />
        ) : (
          <>
            {/* Run-level error */}
            {run.error ? (
              <GlassCard
                tint="rgba(255,77,77,0.06)"
                borderColor="rgba(255,77,77,0.28)"
                style={{ marginBottom: 12 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <Icon name="error" size={14} color={colors.danger} />
                  <Text
                    style={{
                      fontFamily: "SpaceMono_400Regular",
                      fontSize: 10.5,
                      color: colors.danger,
                      textTransform: "uppercase",
                      letterSpacing: 0.1,
                    }}
                  >
                    run error
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 12,
                    color: colors.danger,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 18,
                    opacity: 0.9,
                  }}
                >
                  {run.error}
                </Text>
              </GlassCard>
            ) : null}

            {/* Agent → human: ask_user question (run paused on INPUT) */}
            {pendingInput.length > 0 ? (
              <GlassCard
                tint="rgba(255,122,26,0.08)"
                borderColor="rgba(255,122,26,0.35)"
                style={{ marginBottom: 12 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <Icon name="contact_support" size={16} color={colors.purpleBright} />
                  <Text
                    style={{
                      fontFamily: "Inter_600SemiBold",
                      fontSize: 13,
                      color: colors.purpleBright,
                    }}
                  >
                    The agent needs your input
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textPrimary,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 19,
                    marginBottom: 12,
                  }}
                >
                  {pendingInput[0].description}
                </Text>
                <TextInput
                  value={answer}
                  onChangeText={setAnswer}
                  placeholder="Type your answer…"
                  placeholderTextColor={colors.textFaint}
                  multiline
                  style={{
                    backgroundColor: "rgba(255,255,255,0.04)",
                    borderWidth: 1,
                    borderColor: "rgba(255,122,26,0.22)",
                    borderRadius: radii.sm,
                    padding: 12,
                    color: colors.textPrimary,
                    fontFamily: "Inter_400Regular",
                    fontSize: 13,
                    minHeight: 64,
                    textAlignVertical: "top",
                    marginBottom: 10,
                  }}
                />
                <Button
                  onPress={() => sendAnswer(pendingInput[0].id)}
                  loading={answerBusy}
                  icon="send"
                  fullWidth
                >
                  Send answer
                </Button>
              </GlassCard>
            ) : null}

            {/* Step stream */}
            {(run.steps ?? []).length === 0 ? (
              <View style={{ marginTop: 24 }}>
                <EmptyState icon="account_tree" title="No steps yet" />
              </View>
            ) : (
              <View style={{ marginTop: 4 }}>
                {(run.steps ?? []).map((s, idx) => (
                  <StepNode
                    key={s.id ?? idx}
                    step={s}
                    isLast={idx === (run.steps ?? []).length - 1}
                  />
                ))}
              </View>
            )}

            {/* Report objectionable AI output (Apple 1.2 / Play AI-GC) */}
            <ReportOutputRow target={`run:${run.id}`} />
          </>
        )}
      </ScrollView>

      {/* Sticky steer composer — only shown while live */}
      {isLive && (
        <SteerComposer
          value={steer}
          onChange={setSteer}
          onSend={sendSteer}
          busy={steerBusy}
          feedback={steerMsg}
        />
      )}
    </KeyboardAvoidingView>
  );
}
