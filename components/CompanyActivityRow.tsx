import { Text, View, useWindowDimensions } from "react-native";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";
import { timeAgo } from "../lib/timeAgo";
import { companyActivityPresentation } from "../lib/companyActivity";
import type { CompanyActivityItem } from "../lib/api";

interface CompanyActivityRowProps {
  item: CompanyActivityItem;
  isLast?: boolean;
}

/**
 * Company activity row for the sanitized `activity-feed` items. Separate from
 * ActivityRow (which still renders the dashboard's raw audit-log shape).
 * Reads only `action`, `at`, `actor`, `summary` — no raw log body.
 */
export function CompanyActivityRow({ item, isLast }: CompanyActivityRowProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { label, actor, tone, icon } = companyActivityPresentation(item, colors);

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
          key={`company-activity-copy-${fontScale}`}
          numberOfLines={1}
          style={{ fontSize: 13, fontFamily: "Inter_400Regular" }}
        >
          <Text style={{ color: tone, fontWeight: "600", fontFamily: "Inter_600SemiBold" }}>
            {label}
          </Text>
          {actor ? "  " : ""}
          <Text style={{ color: colors.textSecondary }}>{actor}</Text>
        </Text>
      </View>
      <Text
        style={{ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular" }}
      >
        {timeAgo(item.at)}
      </Text>
    </View>
  );
}
