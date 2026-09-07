import { Text, View } from "react-native";
import { Icon } from "./Icon";
import { GlassCard } from "./GlassCard";
import { StatusDot } from "./StatusDot";
import { useTheme } from "../lib/useTheme";
import { Skeleton } from "./Skeleton";

export type MetricTone = "cyan" | "purple" | "amber" | "green" | "red";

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
  const { colors } = useTheme();
  const TONE: Record<MetricTone, { bg: string; color: string }> = {
    cyan: { bg: colors.selected, color: colors.cyanLight },
    purple: { bg: colors.selected, color: colors.purpleLight },
    amber: { bg: colors.selected, color: colors.warning },
    green: { bg: colors.selected, color: colors.success },
    red: { bg: colors.selected, color: colors.danger },
  };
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
            fontFamily: "Inter_700Bold",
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
