import { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Pipeline } from "../../lib/api";
import { colors, radii } from "../../lib/theme";
import { useReducedMotion } from "../../lib/useReducedMotion";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusPill } from "../../components/StatusPill";
import { StatusDot } from "../../components/StatusDot";
import { StepRow } from "../../components/StepRow";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { SectionHead } from "../../components/SectionHead";
import { useT } from "../../lib/i18n";

// ─── Arc node dot + animated connector rail (FORGE pipeline stream) ──────────
interface ArcNodeProps {
  /** arc = completed, ember = running, steel = pending */
  tone: "arc" | "ember" | "steel";
  isLast?: boolean;
  /** Animate the rail in (show = mount-in effect). */
  show?: boolean;
}

function ArcNode({ tone, isLast, show }: ArcNodeProps) {
  const reduced = useReducedMotion();
  const scaleY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (isLast || reduced) return;
    if (show) {
      Animated.timing(scaleY, {
        toValue: 1,
        duration: 450,
        delay: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [show, isLast, reduced, scaleY]);

  const dotColor =
    tone === "arc"
      ? colors.cobaltGlow
      : tone === "ember"
        ? colors.purpleBright
        : colors.steelShadow;

  const borderColor =
    tone === "arc"
      ? colors.cobaltGlow
      : tone === "ember"
        ? colors.purpleBright
        : colors.steelHighlight;

  const railColor =
    tone === "arc" ? "rgba(59,130,246,0.55)" : "rgba(59,130,246,0.15)";

  return (
    <View style={{ alignItems: "center", width: 28 }}>
      {/* Node dot */}
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: colors.voidSurface,
          borderWidth: 2,
          borderColor,
          alignItems: "center",
          justifyContent: "center",
          marginTop: 16,
          zIndex: 2,
          shadowColor: dotColor,
          shadowOpacity: tone !== "steel" ? 0.65 : 0,
          shadowRadius: tone === "ember" ? 10 : 6,
          shadowOffset: { width: 0, height: 0 },
          elevation: tone !== "steel" ? 4 : 0,
        }}
      >
        {tone === "arc" && (
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.cobaltGlow,
            }}
          />
        )}
        {tone === "ember" && (
          <StatusDot status="running" ping size={5} />
        )}
      </View>

      {/* Connector rail — animated scaleY from top */}
      {!isLast && (
        <Animated.View
          style={{
            width: 2,
            flex: 1,
            marginTop: 4,
            minHeight: 24,
            backgroundColor: railColor,
            borderRadius: 1,
            transformOrigin: "top",
            transform: reduced ? [] : [{ scaleY }],
          }}
        />
      )}
    </View>
  );
}

// ─── FORGE step card (replaces plain StepRow inside a steel card) ─────────────
interface ForgeStepProps {
  step: { name: string; description?: string; status?: string };
  index: number;
  isLast: boolean;
  show: boolean;
}

function ForgeStep({ step, index, isLast, show }: ForgeStepProps) {
  const status = (step.status ?? "pending") as "completed" | "running" | "pending";
  const tone: ArcNodeProps["tone"] =
    status === "completed" ? "arc" : status === "running" ? "ember" : "steel";

  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(14)).current;

  useEffect(() => {
    if (reduced || !show) return;
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 400,
        delay: index * 60,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 400,
        delay: index * 60,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [show, reduced, index, opacity, translateY]);

  const statusColor =
    tone === "arc"
      ? colors.cobaltGlow
      : tone === "ember"
        ? colors.purpleBright
        : colors.textFaint;

  return (
    <Animated.View
      style={[
        { flexDirection: "row", gap: 14 },
        !reduced && { opacity, transform: [{ translateY }] },
      ]}
    >
      {/* Rail + node */}
      <ArcNode tone={tone} isLast={isLast} show={show} />

      {/* Step card */}
      <View style={{ flex: 1, paddingBottom: isLast ? 0 : 14 }}>
        <GlassCard
          tint={
            tone === "arc"
              ? "rgba(59,130,246,0.06)"
              : tone === "ember"
                ? "rgba(255,122,26,0.07)"
                : "rgba(20,23,31,0.60)"
          }
          borderColor={
            tone === "arc"
              ? "rgba(59,130,246,0.28)"
              : tone === "ember"
                ? "rgba(255,122,26,0.35)"
                : colors.steelShadow
          }
          padding={14}
          style={{ marginTop: 8 }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
            }}
          >
            {/* Step number / icon */}
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 7,
                backgroundColor:
                  tone === "arc"
                    ? "rgba(59,130,246,0.18)"
                    : tone === "ember"
                      ? "rgba(255,122,26,0.18)"
                      : "rgba(58,65,80,0.30)",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {status === "completed" ? (
                <Icon name="check" size={13} color={colors.cobaltGlow} />
              ) : (
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "700",
                    fontFamily: "SpaceGrotesk_700Bold",
                    color: statusColor,
                  }}
                >
                  {index + 1}
                </Text>
              )}
            </View>

            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "600",
                  fontFamily: "Inter_600SemiBold",
                  color: colors.textPrimary,
                  letterSpacing: -0.1,
                }}
              >
                {step.name}
              </Text>
              {step.description && (
                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textMuted,
                    marginTop: 2,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 16,
                  }}
                >
                  {step.description}
                </Text>
              )}
            </View>

            {/* Status badge */}
            {status === "running" && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: radii.pill,
                  backgroundColor: "rgba(255,122,26,0.14)",
                  borderWidth: 1,
                  borderColor: "rgba(255,122,26,0.35)",
                }}
              >
                <StatusDot status="running" ping size={5} />
                <Text
                  style={{
                    fontSize: 10,
                    fontFamily: "SpaceGrotesk_700Bold",
                    color: colors.purpleBright,
                    letterSpacing: 0.6,
                    textTransform: "uppercase",
                  }}
                >
                  live
                </Text>
              </View>
            )}
            {status === "completed" && (
              <Text
                style={{
                  fontSize: 10,
                  fontFamily: "SpaceGrotesk_700Bold",
                  color: colors.cobaltGlow,
                  letterSpacing: 0.6,
                  textTransform: "uppercase",
                  opacity: 0.7,
                }}
              >
                done
              </Text>
            )}
          </View>
        </GlassCard>
      </View>
    </Animated.View>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────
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
  // Controls staggered step-list animation; flips true after data loads.
  const [stepsVisible, setStepsVisible] = useState(false);

  const load = useCallback(async () => {
    if (!token || !id) return;
    try {
      const p = await api.getPipeline(token, id);
      setPipeline(p);
    } catch {
      // ignore
    } finally {
      setLoaded(true);
      // Short microtask delay so layout settles before animating steps in.
      setTimeout(() => setStepsVisible(true), 80);
    }
  }, [token, id]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setStepsVisible(false);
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
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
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
            {/* ── Hero steel card: status + meta ──────────────────────── */}
            <GlassCard
              tint="rgba(20,23,31,0.80)"
              borderColor={colors.steelHighlight}
              padding={18}
              style={{ marginBottom: 14 }}
            >
              {/* Pipeline name + status row */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 10,
                }}
              >
                {/* Arc-blue pipeline icon badge */}
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: "rgba(59,130,246,0.14)",
                    borderWidth: 1,
                    borderColor: "rgba(59,130,246,0.30)",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon name="account_tree" size={18} color={colors.cobaltGlow} />
                </View>

                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      fontFamily: "SpaceGrotesk_700Bold",
                      color: colors.textPrimary,
                      letterSpacing: -0.3,
                    }}
                  >
                    {pipeline.name}
                  </Text>
                  <View
                    style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3 }}
                  >
                    <StatusPill status={pipeline.status?.toLowerCase() ?? "draft"} />
                    <Text
                      style={{
                        fontSize: 11,
                        color: colors.textFaint,
                        fontFamily: "Inter_400Regular",
                      }}
                    >
                      ·
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        color: colors.textFaint,
                        fontFamily: "Inter_400Regular",
                      }}
                    >
                      {pipeline.steps?.length ?? 0}{" "}
                      {(pipeline.steps?.length ?? 0) === 1 ? "step" : "steps"}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Description */}
              {pipeline.description && (
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textSecondary,
                    lineHeight: 20,
                    fontFamily: "Inter_400Regular",
                    marginBottom: 4,
                  }}
                >
                  {pipeline.description}
                </Text>
              )}
            </GlassCard>

            {/* ── Arc-pill run trigger ─────────────────────────────────── */}
            <Button
              onPress={handleRun}
              loading={running}
              icon="play_arrow"
              fullWidth
              style={{ marginBottom: 14 }}
            >
              Run pipeline
            </Button>

            {/* ── Feedback banner (arc-tinted) ─────────────────────────── */}
            {feedback && (
              <GlassCard
                tint="rgba(59,130,246,0.07)"
                borderColor="rgba(59,130,246,0.25)"
                padding={13}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 16,
                }}
              >
                <Icon name="check_circle" size={18} color={colors.cobaltGlow} />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 12,
                    color: colors.textSecondary,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 18,
                  }}
                >
                  {feedback}
                </Text>
              </GlassCard>
            )}

            {/* ── FORGE pipeline stream — step list with arc node rail ── */}
            <SectionHead title={t("workflows.steps")} />

            {(pipeline.steps ?? []).length === 0 ? (
              <GlassCard padding={0}>
                <EmptyState icon="account_tree" title={t("workflows.noSteps")} />
              </GlassCard>
            ) : (
              <View style={{ paddingLeft: 4, paddingTop: 4, paddingBottom: 8 }}>
                {pipeline.steps.map((step: any, idx: number, arr: any[]) => (
                  <ForgeStep
                    key={idx}
                    step={{
                      name: step.name ?? step.tool ?? `Step ${idx + 1}`,
                      description: step.description,
                      status:
                        idx < arr.length - 2
                          ? "completed"
                          : idx === arr.length - 2
                            ? "running"
                            : "pending",
                    }}
                    index={idx}
                    isLast={idx === arr.length - 1}
                    show={stepsVisible}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
