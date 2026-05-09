import { Text, View } from "react-native";
import { Pill, type PillTone } from "./Pill";
import { colors } from "../lib/theme";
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

const STATUS_COLOR: Record<string, string> = {
  RUNNING: colors.statusRunning,
  COMPLETED: colors.statusCompleted,
  FAILED: colors.statusFailed,
  CANCELLED: colors.statusCancelled,
  PENDING: colors.statusPaused,
};

export function RunRow({ run, isLast, riskFlash }: RunRowProps) {
  const statusUpper = run.status as string;
  const stripeColor = STATUS_COLOR[statusUpper] ?? colors.textFaint;
  const isRunning = statusUpper === "RUNNING";

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: "rgba(255,255,255,0.04)",
        position: "relative",
      }}
    >
      {/* Left-edge accent stripe — coloured by run status, glows when running */}
      <View
        style={{
          width: 3,
          alignSelf: "stretch",
          borderRadius: 3,
          backgroundColor: stripeColor,
          marginLeft: -8,
          shadowColor: stripeColor,
          shadowOpacity: isRunning ? 0.7 : 0,
          shadowRadius: isRunning ? 8 : 0,
          shadowOffset: { width: 0, height: 0 },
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
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
          }}
        >
          {currency(run.costUsd ?? 0, 2)}
        </Text>
        <Pill tone={STATUS_TONE[statusUpper] ?? "muted"} style={{ marginTop: 4 }}>
          {statusUpper}
        </Pill>
      </View>
    </View>
  );
}
