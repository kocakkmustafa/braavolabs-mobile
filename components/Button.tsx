import { ReactNode } from "react";
import { ActivityIndicator, I18nManager, Platform, Pressable, Text, View, ViewStyle, useWindowDimensions } from "react-native";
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
  // Android measures an Arabic label a hair narrower than it draws it and breaks it in two although there is room: letters
  // that join take no letter spacing, and a space at the end is measured but never moves a word to the next line.
  const joined = Platform.OS === "android" && I18nManager.isRTL;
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
          alignSelf: fullWidth ? "stretch" : "flex-start",
        },
        style,
      ]}
    >
      <View
        style={{
          paddingVertical: 12,
          paddingHorizontal: 18,
          // Large text: the icon stands above the label, so the label has the whole width.
          flexDirection: (icon || iconRight) && fontScale >= 1.5 ? "column" : "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          minHeight: 44,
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
                letterSpacing: joined ? 0 : -0.1,
                flexShrink: 1,
                textAlign: "center",
              }}
            >
              {joined && typeof children === "string" ? `${children} ` : children}
            </Text>
            {iconRight && <Icon name={iconRight} size={18} color={tone} />}
          </>
        )}
      </View>
    </Pressable>
  );
}
