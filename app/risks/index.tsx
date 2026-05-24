import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type RiskEvent } from "../../lib/api";
import { colors } from "../../lib/theme";
import { timeAgo } from "../../lib/timeAgo";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Pill } from "../../components/Pill";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { useT } from "../../lib/i18n";

const SEV_TONE: Record<
  RiskEvent["severity"],
  { color: string; bg: string; border: string; pillTone: "red" | "amber" | "cyan"; iconBg: string }
> = {
  CRITICAL: {
    color: "#f87171",
    bg: "rgba(248,113,113,0.06)",
    border: "rgba(248,113,113,0.25)",
    pillTone: "red",
    iconBg: "rgba(248,113,113,0.18)",
  },
  HIGH: {
    color: "#f87171",
    bg: "rgba(248,113,113,0.06)",
    border: "rgba(248,113,113,0.25)",
    pillTone: "red",
    iconBg: "rgba(248,113,113,0.18)",
  },
  MEDIUM: {
    color: "#fbbf24",
    bg: "rgba(251,191,36,0.05)",
    border: "rgba(251,191,36,0.20)",
    pillTone: "amber",
    iconBg: "rgba(251,191,36,0.18)",
  },
  LOW: {
    color: "#a4e6ff",
    bg: "rgba(0,209,255,0.04)",
    border: "rgba(0,209,255,0.15)",
    pillTone: "cyan",
    iconBg: "rgba(0,209,255,0.18)",
  },
};

const TYPE_ICON: Record<string, string> = {
  "cost.anomaly": "paid",
  "loop.detected": "content_copy",
  "brand.violation": "campaign",
  "compliance": "gavel",
  "tone": "campaign",
  "duplicate": "content_copy",
  "latency": "speed",
};

export default function RisksScreen() {
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [events, setEvents] = useState<RiskEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Tracks which risk IDs we've already shown to the user. Anything
  // we render whose ID isn't in this set triggers the one-shot
  // red→amber stripe flash. We populate the set on first paint with
  // every existing event so users don't get a wall of flashes when
  // the screen first opens; only newly-arrived events flash.
  const seenIdsRef = useRef<Set<string>>(new Set());
  const firstPaintRef = useRef(true);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api.riskEvents(token, 50);
      setEvents(data);
    } catch {
      // ignore
    } finally {
      setLoaded(true);
    }
  }, [token]);

  // After every render, mark all current event IDs as seen. The
  // RiskCard captures `isNew` at mount-time (via useRef + initial
  // render) so this update doesn't cancel an in-flight flash.
  useEffect(() => {
    if (firstPaintRef.current) {
      events.forEach((e) => seenIdsRef.current.add(e.id));
      firstPaintRef.current = false;
    }
  }, [events]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const high = events.filter((e) => e.severity === "HIGH" || e.severity === "CRITICAL").length;
  const med = events.filter((e) => e.severity === "MEDIUM").length;
  const low = events.filter((e) => e.severity === "LOW").length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader
        title={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="shield" size={22} color={colors.danger} />
            <Text
              style={{
                fontSize: 20,
                fontWeight: "700",
                color: colors.textPrimary,
                fontFamily: "SpaceGrotesk_700Bold",
                letterSpacing: -0.4,
              }}
            >
              Risk Shield
            </Text>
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
        {/* Summary card */}
        <GlassCard
          padding={12}
          style={{
            marginBottom: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 20,
                color: colors.textPrimary,
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
                letterSpacing: -0.4,
              }}
            >
              {high} high{" "}
              <Text
                style={{
                  fontSize: 13,
                  color: colors.textMuted,
                  fontWeight: "500",
                  fontFamily: "Inter_500Medium",
                }}
              >
                · {med} med · {low} low
              </Text>
            </Text>
            <Text
              style={{
                fontSize: 11,
                color: colors.textMuted,
                marginTop: 2,
                fontFamily: "Inter_400Regular",
              }}
            >
              last 24 hours
            </Text>
          </View>
          <Pill
            tone="green"
            leading={<Icon name="trending_down" size={12} color={colors.success} />}
          >
            vs last week
          </Pill>
        </GlassCard>

        {!loaded ? (
          <View style={{ gap: 12 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={92} radius={20} />
            ))}
          </View>
        ) : events.length === 0 ? (
          <GlassCard>
            <EmptyState
              icon="shield"
              title={t("risks.allClear")}
              description="No risk events in the last 30 days. Your sentinel is on watch."
            />
          </GlassCard>
        ) : (
          <View style={{ gap: 12 }}>
            {events.map((e) => {
              const isNew = !seenIdsRef.current.has(e.id);
              return <RiskCard key={e.id} risk={e} flash={isNew} />;
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/**
 * One risk event card. The left-edge stripe normally renders in the
 * severity colour; for newly-arrived high-severity events, a 600ms
 * red→amber→red one-shot fires on first mount to draw the eye.
 */
function RiskCard({ risk, flash }: { risk: RiskEvent; flash: boolean }) {
  const sev = SEV_TONE[risk.severity] ?? SEV_TONE.LOW;
  const icon = TYPE_ICON[risk.type] ?? "shield";

  // We track the flash phase as an Animated value (0 → 1 → 2) and
  // interpolate stripe colour + glow between three colour stops.
  const phase = useRef(new Animated.Value(0)).current;
  const shouldFlash =
    flash && (risk.severity === "HIGH" || risk.severity === "CRITICAL");

  useEffect(() => {
    if (!shouldFlash) return;
    Animated.sequence([
      Animated.timing(phase, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(phase, {
        toValue: 2,
        duration: 400,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();
  }, [shouldFlash, phase]);

  const stripeColor = phase.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [sev.color, colors.warning, sev.color],
  });
  const glowOpacity = phase.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [0.6, 0.9, 0.6],
  });

  return (
    <GlassCard
      tint={sev.bg}
      borderColor={sev.border}
      padding={16}
      style={{ position: "relative", overflow: "hidden" }}
    >
      <Animated.View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: 3,
          backgroundColor: stripeColor,
          shadowColor: sev.color,
          shadowOpacity: glowOpacity,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 0 },
        }}
      />
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 9,
            backgroundColor: sev.iconBg,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={icon} size={16} color={sev.color} />
        </View>
        <View style={{ flex: 1 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              marginBottom: 4,
            }}
          >
            <Pill tone={sev.pillTone}>{risk.severity}</Pill>
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: colors.textSecondary,
                fontFamily: "Inter_600SemiBold",
              }}
            >
              {risk.type}
            </Text>
            <View style={{ flex: 1 }} />
            <Text
              style={{
                fontSize: 11,
                color: colors.textFaint,
                fontFamily: "Inter_400Regular",
              }}
            >
              {timeAgo(risk.createdAt)}
            </Text>
          </View>
          <Text
            style={{
              fontSize: 13,
              color: colors.textPrimary,
              lineHeight: 19,
              fontFamily: "Inter_400Regular",
            }}
          >
            {risk.message}
          </Text>
        </View>
      </View>
    </GlassCard>
  );
}
