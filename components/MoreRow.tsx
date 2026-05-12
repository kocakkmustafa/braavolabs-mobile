import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { colors } from "../lib/theme";

export type MoreRowTone = "cyan" | "purple" | "amber" | "red" | "muted";

const TONE: Record<MoreRowTone, { bg: string; color: string }> = {
  cyan: { bg: "rgba(0,209,255,0.10)", color: colors.cyanLight },
  purple: { bg: "rgba(109,17,173,0.18)", color: colors.purpleLight },
  amber: { bg: "rgba(251,191,36,0.10)", color: colors.warning },
  red: { bg: "rgba(248,113,113,0.10)", color: colors.danger },
  muted: { bg: "rgba(255,255,255,0.04)", color: colors.textSecondary },
};

interface MoreRowProps {
  icon: string;
  title: string;
  subtitle?: string;
  tone?: MoreRowTone;
  isLast?: boolean;
  onPress?: () => void;
}

/**
 * Settings-list row: tinted icon square + title + sub + chevron.
 * Mirrors the design's `MoreRow` used in the More tab and Settings.
 */
export function MoreRow({
  icon,
  title,
  subtitle,
  tone = "cyan",
  isLast,
  onPress,
}: MoreRowProps) {
  const t = TONE[tone];
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress?.();
      }}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: "rgba(255,255,255,0.04)",
        minHeight: 44,
      })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 14,
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            backgroundColor: t.bg,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={icon} size={18} color={t.color} />
        </View>
        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontSize: 14,
              fontWeight: "600",
              fontFamily: "Inter_600SemiBold",
              color: colors.textPrimary,
            }}
          >
            {title}
          </Text>
          {subtitle && (
            <Text
              style={{
                fontSize: 11,
                color: colors.textMuted,
                marginTop: 2,
                fontFamily: "Inter_400Regular",
              }}
            >
              {subtitle}
            </Text>
          )}
        </View>
        <Icon name="chevron_right" size={20} color={colors.textFaint} />
      </View>
    </Pressable>
  );
}
