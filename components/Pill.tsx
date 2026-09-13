import { useTheme } from "../lib/useTheme";
import { ReactNode } from "react";
import { Text, View, ViewStyle } from "react-native";

export type PillTone = "cyan" | "purple" | "amber" | "green" | "red" | "muted";

interface PillProps {
  children: ReactNode;
  tone?: PillTone;
  /** Disable when the caller supplies locale-aware casing or literal text. */
  uppercase?: boolean;
  /** Rendered inside the pill before children — usually an Icon. */
  leading?: ReactNode;
  style?: ViewStyle;
}

/**
 * Compact semantic status label on a quiet bordered surface.
 */
export function Pill({ children, tone = "cyan", uppercase = true, leading, style }: PillProps) {
  const { colors } = useTheme();
  const toneColors: Record<PillTone, string> = {
    cyan: colors.primary,
    purple: colors.secondary,
    amber: colors.warning,
    green: colors.success,
    red: colors.danger,
    muted: colors.textSecondary,
  };
  const t = { bg: colors.selected, border: colors.glassBorder, text: toneColors[tone] };
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 999,
          backgroundColor: t.bg,
          borderWidth: 1,
          borderColor: t.border,
          alignSelf: "flex-start",
        },
        style,
      ]}
    >
      {leading}
      <Text
        style={{
          color: t.text,
          fontSize: 11,
          fontWeight: "600",
          fontFamily: "Inter_600SemiBold",
          letterSpacing: 0.4,
          textTransform: uppercase ? "uppercase" : "none",
        }}
      >
        {children}
      </Text>
    </View>
  );
}
