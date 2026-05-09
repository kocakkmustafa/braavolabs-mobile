import { useEffect, useRef } from "react";
import { Animated, View } from "react-native";
import { colors } from "../lib/theme";
import { useReducedMotion } from "../lib/useReducedMotion";

type StatusName =
  | "running"
  | "completed"
  | "paused"
  | "failed"
  | "cancelled"
  | "active"
  | "draft"
  | "archived"
  | "pending"
  | "approved"
  | "rejected"
  | "high"
  | "medium"
  | "low";

interface StatusDotProps {
  /** Either a status name (mapped to colour) or an explicit colour. */
  status?: StatusName;
  color?: string;
  size?: number;
  /** Show the outward ping ring (use for live / running states). */
  ping?: boolean;
}

const STATUS_COLOR: Record<StatusName, string> = {
  running: colors.statusRunning,
  active: colors.statusRunning,
  completed: colors.statusCompleted,
  approved: colors.statusCompleted,
  paused: colors.statusPaused,
  pending: colors.statusPaused,
  medium: colors.statusPaused,
  failed: colors.statusFailed,
  rejected: colors.statusFailed,
  high: colors.statusFailed,
  cancelled: colors.statusCancelled,
  draft: colors.textMuted,
  archived: colors.textFaint,
  low: colors.cyanLight,
};

/**
 * Coloured dot (with optional outward ping) for status indicators.
 * Running/active variants get a subtle box-shadow glow that bleeds
 * cyan into the surrounding pixels — matches the design's `bv-dot
 * .bv-running` rule.
 */
export function StatusDot({ status, color, size = 8, ping }: StatusDotProps) {
  const resolved = color ?? (status ? STATUS_COLOR[status] : colors.statusRunning);
  const isLive = status === "running" || status === "active";

  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(0.5)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!ping || reduced) return;
    const loop = Animated.loop(
      Animated.parallel([
        Animated.timing(scale, {
          toValue: 2.5,
          duration: 2000,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0,
          duration: 2000,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [ping, reduced, scale, opacity]);

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: resolved,
        position: "relative",
        shadowColor: resolved,
        shadowOpacity: isLive ? 0.7 : 0,
        shadowRadius: isLive ? 6 : 0,
        shadowOffset: { width: 0, height: 0 },
        elevation: isLive ? 4 : 0,
      }}
    >
      {ping && !reduced && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: -size,
            left: -size,
            width: size * 3,
            height: size * 3,
            borderRadius: size * 1.5,
            backgroundColor: resolved,
            opacity,
            transform: [{ scale }],
          }}
        />
      )}
    </View>
  );
}
