import { Text, View } from "react-native";
import { Pill, type PillTone } from "./Pill";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { timeAgo } from "../lib/timeAgo";
import { currency } from "../lib/format";
import type { Run } from "../lib/api";

interface RunRowProps {
  run: Run;
  isLast?: boolean;
  /** When true, the left-edge stripe flashes red→amber once. */
  riskFlash?: boolean;
}

const STATUS_TONE: Record<string, PillTone> = {
  RUNNING: "cyan",
  COMPLETED: "green",
  FAILED: "red",
  CANCELLED: "purple",
  PENDING: "amber",
};

export function RunRow({ run, isLast, riskFlash }: RunRowProps) {
  const { colors } = useTheme();
  const t = useT();
  const STATUS_COLOR: Record<string, string> = {
    RUNNING: colors.statusRunning,
    COMPLETED: colors.statusCompleted,
    FAILED: colors.statusFailed,
    CANCELLED: colors.statusCancelled,
    PENDING: colors.statusPaused,
  };
  const statusUpper = run.status as string;
  const stripeColor = STATUS_COLOR[statusUpper] ?? colors.textFaint;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: colors.glassBorder,
        position: "relative",
      }}
    >
      {/* Leading accent stripe — coloured by run status */}
      <View
        style={{
          width: 3,
          alignSelf: "stretch",
          borderRadius: 3,
          backgroundColor: stripeColor,
          marginLeft: -8,
        }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            fontSize: 13,
            fontWeight: "600",
            fontFamily: "Inter_600SemiBold",
            color: colors.textPrimary,
          }}
        >
          {`run_${run.id.slice(0, 6)}`}
        </Text>
        <Text
          style={{
            fontSize: 11,
            color: colors.textMuted,
            marginTop: 2,
            fontFamily: "Inter_400Regular",
          }}
        >
          {timeAgo(run.startedAt)}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text
          style={{
            fontSize: 14,
            color: colors.textPrimary,
            fontFamily: "Inter_700Bold",
            fontWeight: "700",
          }}
        >
          {currency(run.costUsd, 2)}
        </Text>
        <Pill tone={STATUS_TONE[statusUpper] ?? "muted"} style={{ marginTop: 4 }}>
          {t(`status.${statusUpper.toLowerCase()}`)}
        </Pill>
      </View>
    </View>
  );
}
