import { ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View, ViewStyle, useWindowDimensions } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";

interface ButtonProps {
  children: ReactNode;
  onPress?: () => void;
  variant?: "primary" | "ghost" | "danger";
  loading?: boolean;
  disabled?: boolean;
  icon?: string;
  iconRight?: string;
  fullWidth?: boolean;
  style?: ViewStyle;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

/** Flat action surface. The inner View preserves NativeWind row layout. */
export function Button({
  children,
  onPress,
  variant = "primary",
  loading,
  disabled,
  icon,
  iconRight,
  fullWidth,
  style,
  accessibilityLabel,
  accessibilityHint,
}: ButtonProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const primary = variant === "primary";
  const danger = variant === "danger";
  const tone = primary ? colors.onPrimary : danger ? colors.danger : colors.textPrimary;
  const handlePress = () => {
    if (loading || disabled) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onPress?.();
  };
  const resolvedLabel =
    accessibilityLabel ?? (typeof children === "string" ? children : undefined);

  return (
    <Pressable
      cssInterop={false}
      onPress={handlePress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={resolvedLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
      style={({ pressed }) => [
        {
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: primary ? colors.buttonPrimary : colors.surface,
          borderWidth: 1,
          borderColor: primary ? colors.buttonPrimary : danger ? colors.danger : colors.glassBorder,
          alignSelf: fullWidth ? "stretch" : "flex-start",
        },
        style,
      ]}
    >
      <View
        style={{
          paddingVertical: 12,
          paddingHorizontal: 18,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          minHeight: 44,
          flexWrap: "wrap",
        }}
      >
        {loading ? (
          <ActivityIndicator color={tone} size="small" />
        ) : (
          <>
            {icon && <Icon name={icon} size={18} color={tone} />}
            <Text
              key={Platform.OS === "android" ? `button-label-${fontScale}` : undefined}
              style={{
                color: tone,
                fontWeight: "600",
                fontSize: 14,
                fontFamily: "Inter_600SemiBold",
                letterSpacing: -0.1,
                flexShrink: 1,
                textAlign: "center",
              }}
            >
              {children}
            </Text>
            {iconRight && <Icon name={iconRight} size={18} color={tone} />}
          </>
        )}
      </View>
    </Pressable>
  );
}
