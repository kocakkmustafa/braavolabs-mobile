import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { Icon } from "./Icon";
import { colors } from "../lib/theme";
import { t } from "../lib/i18n";

interface BackButtonProps {
  onPress?: () => void;
}

/**
 * Glass-square back chevron — used in BackHeader and any detail screen
 * that needs an isolated back affordance. Matches the design's 40×40
 * rounded-square pattern with translucent white@4% surface.
 */
export function BackButton({ onPress }: BackButtonProps) {
  const router = useRouter();
  return (
    <Pressable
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
          backgroundColor: "rgba(255,255,255,0.04)",
          borderWidth: 1,
          borderColor: "rgba(255,255,255,0.06)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="chevron_left" size={22} color={colors.textSecondary} />
      </View>
    </Pressable>
  );
}
