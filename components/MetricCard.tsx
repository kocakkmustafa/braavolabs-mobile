import { Text, View } from "react-native";
import { Icon } from "./Icon";
import { GlassCard } from "./GlassCard";
import { StatusDot } from "./StatusDot";
import { colors } from "../lib/theme";
import { Skeleton } from "./Skeleton";

export type MetricTone = "cyan" | "purple" | "amber" | "green" | "red";

const TONE: Record<MetricTone, { bg: string; color: string }> = {
  cyan: { bg: "rgba(0,209,255,0.10)", color: colors.cyanLight },
  purple: { bg: "rgba(109,17,173,0.18)", color: colors.purpleLight },
  amber: { bg: "rgba(251,191,36,0.10)", color: colors.warning },
  green: { bg: "rgba(52,211,153,0.10)", color: colors.success },
  red: { bg: "rgba(248,113,113,0.10)", color: colors.danger },
};

interface MetricCardProps {
  icon: string;
  label: string;
  value: string | number;
  subtitle?: string;
  tone?: MetricTone;
  /** Adds a pulsing live dot in the top-right corner. */
  live?: boolean;
  loaded?: boolean;
}

/**
 * Metric tile — icon in a tone-tinted square, big numeric value,
 * uppercase label, optional sub. Direct port of the design's
 * MetricCard component.
 */
export function MetricCard({
  icon,
  label,
  value,
  subtitle,
  tone = "cyan",
  live,
  loaded = true,
}: MetricCardProps) {
  const t = TONE[tone];
  return (
    <GlassCard padding={14} style={{ position: "relative", flex: 1 }}>
      {live && (
        <View style={{ position: "absolute", top: 12, right: 12 }}>
          <StatusDot status="running" ping size={7} />
        </View>
      )}
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 9,
          backgroundColor: t.bg,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 12,
        }}
      >
        <Icon name={icon} size={18} color={t.color} />
      </View>
      {!loaded ? (
        <Skeleton width={80} height={26} />
      ) : (
        <Text
          style={{
            fontSize: 26,
            color: colors.textPrimary,
            lineHeight: 28,
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
            letterSpacing: -0.5,
          }}
        >
          {value}
        </Text>
      )}
      <Text
        style={{
          fontSize: 11,
          color: colors.textMuted,
          marginTop: 4,
          fontFamily: "Inter_600SemiBold",
          fontWeight: "600",
          textTransform: "uppercase",
          letterSpacing: 0.6,
        }}
      >
        {label}
      </Text>
      {subtitle && (
        <Text
          style={{
            fontSize: 11,
            color: colors.textSecondary,
            marginTop: 2,
            fontFamily: "Inter_400Regular",
          }}
        >
          {subtitle}
        </Text>
      )}
    </GlassCard>
  );
}
