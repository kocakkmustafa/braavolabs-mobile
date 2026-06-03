import { ReactNode } from "react";
import { View, ViewProps, ViewStyle } from "react-native";
import { BlurView } from "expo-blur";

interface GlassCardProps extends ViewProps {
  children: ReactNode;
  /** Optional intensity override. Default 30 (matches design's 20px blur). */
  intensity?: number;
  /** Optional background colour override (e.g. tinted variant). */
  tint?: string;
  /** Optional border colour override (e.g. amber for warning banner). */
  borderColor?: string;
  /** Padding shorthand — defaults to 16. */
  padding?: number;
}

/**
 * Glassmorphic card surface — equivalent of `.bv-glass` from the
 * design bundle. Native blur via expo-blur, translucent surface tint
 * on top so content stays legible. The gradient-border-on-hover
 * effect from web doesn't translate to mobile (no hover); we keep
 * the static border at white@5% which matches the resting state.
 */
export function GlassCard({
  children,
  intensity = 30,
  tint,
  borderColor,
  padding = 16,
  style,
  className,
  ...rest
}: GlassCardProps) {
  return (
    <View
      {...rest}
      className={className}
      style={[
        {
          borderRadius: 20,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: borderColor ?? "#232833",
          backgroundColor: tint ?? "rgba(20,23,31,0.72)",
          padding,
        },
        style as ViewStyle,
      ]}
    >
      <BlurView
        tint="dark"
        intensity={intensity}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
      />
      {/* THE FORGE — arc-blue rim light on the top edge */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 18,
          right: 18,
          height: 1,
          backgroundColor: "rgba(59,130,246,0.45)",
        }}
      />
      {children}
    </View>
  );
}
