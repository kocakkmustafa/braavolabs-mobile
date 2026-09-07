import { ReactNode } from "react";
import { View, ViewProps, ViewStyle } from "react-native";
import { useTheme } from "../lib/useTheme";

interface GlassCardProps extends ViewProps {
  children: ReactNode;
  /** Legacy compatibility prop; flat surfaces do not use blur. */
  intensity?: number;
  tint?: string;
  borderColor?: string;
  padding?: number;
}

/** Shared solid surface. The legacy name preserves existing screen imports. */
export function GlassCard({
  children,
  intensity: _intensity,
  tint,
  borderColor,
  padding = 16,
  style,
  className,
  ...rest
}: GlassCardProps) {
  const { colors } = useTheme();
  return (
    <View
      {...rest}
      className={className}
      style={[
        {
          borderRadius: 16,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: borderColor ?? colors.glassBorder,
          backgroundColor: tint ?? colors.surface,
          padding,
        },
        style as ViewStyle,
      ]}
    >
      {children}
    </View>
  );
}
