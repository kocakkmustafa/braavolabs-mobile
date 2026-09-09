import { Text, View, useWindowDimensions } from "react-native";
import { Icon } from "./Icon";
import { describeAction, iconForAction } from "../lib/theme";
import { useTheme } from "../lib/useTheme";
import { timeAgo } from "../lib/timeAgo";
import type { ActivityLog } from "../lib/api";

interface ActivityRowProps {
  log: ActivityLog;
  isLast?: boolean;
}

/**
 * Activity feed row — coloured icon square (tinted by action class) +
 * "{verb} {target}" inline + relative time on the right.
 */
export function ActivityRow({ log, isLast }: ActivityRowProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { verb, tone } = describeAction(log.action, colors);
  const icon = iconForAction(log.action);
  const rawTarget =
    typeof log.payload === "object" && log.payload !== null && "target" in log.payload
      ? String((log.payload as { target?: string }).target ?? "")
      : (log.actor ?? "");
  // Suppress raw cuid/database-id targets (e.g. "cmpfgq1sm0005pc01v0pqq5kf")
  // — they leak internal identifiers and add no meaning for the reader.
  const target = /^c[a-z0-9]{20,}$/.test(rawTarget) ? "" : rawTarget;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 10,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: colors.glassBorder,
      }}
    >
      <View
        style={{
          width: 28,
          height: 28,
          borderRadius: 9,
          flexShrink: 0,
          backgroundColor: `${tone}22`,
          borderWidth: 1,
          borderColor: `${tone}33`,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={icon} size={15} color={tone} />
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap" }}>
        <Text
          key={`activity-copy-${fontScale}`}
          numberOfLines={1}
          style={{
            fontSize: 13,
            fontFamily: "Inter_400Regular",
          }}
        >
          <Text style={{ color: tone, fontWeight: "600", fontFamily: "Inter_600SemiBold" }}>
            {verb}
          </Text>
          {"  "}
          <Text style={{ color: colors.textSecondary }}>{target}</Text>
        </Text>
      </View>
      <Text
        style={{
          fontSize: 11,
          color: colors.textFaint,
          fontFamily: "Inter_400Regular",
        }}
      >
        {timeAgo(log.createdAt)}
      </Text>
    </View>
  );
}
