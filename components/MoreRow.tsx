import { I18nManager, Platform, Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";

export type MoreRowTone = "cyan" | "purple" | "amber" | "red" | "muted";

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
  const { colors } = useTheme();
  const TONE: Record<MoreRowTone, { bg: string; color: string }> = {
    cyan: { bg: colors.selected, color: colors.cyanLight },
    purple: { bg: colors.selected, color: colors.purpleLight },
    amber: { bg: colors.selected, color: colors.warning },
    red: { bg: colors.selected, color: colors.danger },
    muted: { bg: colors.selected, color: colors.textSecondary },
  };
  const t = TONE[tone];
  return (
    <Pressable
      cssInterop={false}
      onPress={() => {
        Haptics.selectionAsync();
        onPress?.();
      }}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: colors.glassBorder,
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
              textAlign: Platform.OS === "web" ? undefined : "left",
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
                textAlign: Platform.OS === "web" ? undefined : "left",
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
        <Icon name={I18nManager.isRTL ? "chevron_left" : "chevron_right"} size={20} color={colors.textFaint} />
      </View>
    </Pressable>
  );
}
