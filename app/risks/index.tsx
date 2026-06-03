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
import { StatusDot } from "../../components/StatusDot";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { useT } from "../../lib/i18n";

// Left-border accent + dot variant per severity — matches the mock's
// HARD-STOP (molten), COST-STOP (ember), BRAND-CHECK (arc) pattern.
const SEV_TONE: Record<
  RiskEvent["severity"],
  {
    /** Left-border accent color */
    border: string;
    /** Dot status for StatusDot (risk=molten, running=ember, ok=arc) */
    dotStatus: "high" | "medium" | "low";
    /** Colored label text color */
    labelColor: string;
    /** Human label shown next to the dot */
    label: string;
    /** Subtle card tint */
    tint: string;
  }
> = {
  CRITICAL: {
    border: "#FF4D4D", // --molten
    dotStatus: "high",
    labelColor: "#FF4D4D",
    label: "HARD-STOP",
    tint: "rgba(255,77,77,0.05)",
  },
  HIGH: {
    border: "#FF4D4D", // --molten
    dotStatus: "high",
    labelColor: "#FF4D4D",
    label: "HARD-STOP",
    tint: "rgba(255,77,77,0.05)",
  },
  MEDIUM: {
    border: "#FF7A1A", // --ember
    dotStatus: "medium",
    labelColor: "#FF7A1A",
    label: "COST-STOP",
    tint: "rgba(255,122,26,0.04)",
  },
  LOW: {
    border: "#3B82F6", // --arc
    dotStatus: "low",
    labelColor: "#60A5FA",
    label: "BRAND-CHECK",
    tint: "rgba(59,130,246,0.05)",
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

      {/* Header — title + event count sub-label, matches mock's <h1>+<sub> */}
      <BackHeader
        title={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="shield" size={22} color={colors.danger} />
            <View>
              <Text
                style={{
                  fontSize: 20,
                  fontWeight: "700",
                  color: colors.textPrimary,
                  fontFamily: "SpaceGrotesk_700Bold",
                  letterSpacing: -0.4,
                  lineHeight: 24,
                }}
              >
                Risk Shield
              </Text>
              {loaded && events.length > 0 && (
                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textFaint,
                    fontFamily: "Inter_400Regular",
                    lineHeight: 14,
                  }}
                >
                  {events.length} event{events.length !== 1 ? "s" : ""}
                </Text>
              )}
            </View>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, paddingTop: 4 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {/* Summary row — high / med / low counts */}
        <GlassCard
          padding={14}
          style={{
            marginBottom: 16,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
          }}
        >
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10 }}>
            <SummaryBadge count={high} color={colors.danger} label="high" />
            <SummaryBadge count={med} color={colors.warning} label="med" />
            <SummaryBadge count={low} color={colors.cobaltGlow} label="low" />
          </View>
          <Text
            style={{
              fontSize: 11,
              color: colors.textFaint,
              fontFamily: "Inter_400Regular",
            }}
          >
            last 24 h
          </Text>
        </GlassCard>

        {!loaded ? (
          <View style={{ gap: 12 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={76} radius={16} />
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

// ─── Summary badge ──────────────────────────────────────────────────────────

function SummaryBadge({ count, color, label }: { count: number; color: string; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <Text
        style={{
          fontSize: 17,
          fontWeight: "700",
          color: count > 0 ? color : colors.textFaint,
          fontFamily: "SpaceGrotesk_700Bold",
          letterSpacing: -0.3,
        }}
      >
        {count}
      </Text>
      <Text
        style={{
          fontSize: 11,
          color: colors.textFaint,
          fontFamily: "Inter_400Regular",
        }}
      >
        {label}
      </Text>
    </View>
  );
}

// ─── Risk card ───────────────────────────────────────────────────────────────

/**
 * One risk event card — flat steel with a left-border accent colored by
 * severity (molten HARD-STOP / ember COST-STOP / arc BRAND-CHECK).
 *
 * Matches the mock's `.steel-card.flat.mcard` layout:
 *   [dot] [colored label]  …  [time right-aligned]
 *   [description text below]
 *
 * For newly-arrived high-severity events, a 600ms molten→ember one-shot
 * fires on first mount to draw the eye — left-border flashes brighter.
 */
function RiskCard({ risk, flash }: { risk: RiskEvent; flash: boolean }) {
  const sev = SEV_TONE[risk.severity] ?? SEV_TONE.LOW;

  // One-shot border-glow: 0 → peak → settle. We animate opacity of an
  // overlay view so we avoid re-measuring the card geometry.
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
        useNativeDriver: true,
      }),
      Animated.timing(phase, {
        toValue: 0,
        duration: 400,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [shouldFlash, phase]);

  // Flash overlay opacity
  const flashOpacity = phase.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.18],
  });

  return (
    <View
      style={{
        borderRadius: 16,
        overflow: "hidden",
        backgroundColor: sev.tint,
        borderWidth: 1,
        borderColor: colors.glassBorder,
        // Left accent border — key FORGE detail from the mock
        borderLeftWidth: 3,
        borderLeftColor: sev.border,
      }}
    >
      {/* Flash overlay for new high-severity events */}
      {shouldFlash && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            inset: 0,
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: sev.border,
            opacity: flashOpacity,
            zIndex: 1,
          }}
        />
      )}

      <View style={{ padding: 16 }}>
        {/* Row 1: dot + colored label + time (right) */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 9,
            marginBottom: 8,
          }}
        >
          <StatusDot
            status={sev.dotStatus}
            size={8}
            ping={risk.severity === "HIGH" || risk.severity === "CRITICAL"}
          />

          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: sev.labelColor,
              fontFamily: "Inter_600SemiBold",
              letterSpacing: 0.8,
              textTransform: "uppercase",
            }}
          >
            {sev.label}
          </Text>

          {/* type tag in dim text — keeps it readable without extra chrome */}
          <Text
            style={{
              fontSize: 11,
              color: colors.textFaint,
              fontFamily: "Inter_400Regular",
            }}
          >
            {risk.type}
          </Text>

          {/* Time pushed to the right */}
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

        {/* Row 2: description */}
        <Text
          style={{
            fontSize: 13.5,
            color: colors.textPrimary,
            lineHeight: 20,
            fontFamily: "Inter_400Regular",
          }}
        >
          {risk.message}
        </Text>
      </View>
    </View>
  );
}
