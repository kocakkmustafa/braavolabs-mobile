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
          // 1 → 3: the ring is the dot's size now (see the style below), so
          // this is the whole travel, not an extra multiple on top of it.
          toValue: 3,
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
          // The ring must START at the dot's own size and grow OUT of it.
          // It used to be laid out at 3× the dot before any scaling, so at
          // the top of each 2s cycle it appeared as a solid 50%-opacity disc
          // three times the dot, painted over whatever sat next to it — the
          // header status line, the metric caption, the company name (seen
          // live 2026-07-26, in every locale). Same geometry as the dot +
          // scale 1→3 keeps it invisible at rest and never covers a
          // neighbour at high opacity.
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: resolved,
            opacity,
            transform: [{ scale }],
          }}
        />
      )}
    </View>
  );
}
