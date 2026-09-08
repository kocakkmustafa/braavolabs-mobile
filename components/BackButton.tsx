import { I18nManager, Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";

interface BackButtonProps {
  onPress?: () => void;
}

/**
 * Flat back affordance, retaining the shared 40×40 geometry and hit slop.
 */
export function BackButton({ onPress }: BackButtonProps) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  return (
    <Pressable
      cssInterop={false}
      onPress={onPress ?? (() => router.back())}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={t("common.back")}
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: colors.selected,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={I18nManager.isRTL ? "chevron_right" : "chevron_left"} size={22} color={colors.textSecondary} />
      </View>
    </Pressable>
  );
}
