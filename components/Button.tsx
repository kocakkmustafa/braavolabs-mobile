import { ReactNode, useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  Text,
  View,
  ViewStyle,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { colors, gradients } from "../lib/theme";
import { useReducedMotion } from "../lib/useReducedMotion";

/**
 * Diagonal highlight that sweeps across primary buttons every ~8s —
 * matches the design's `bv-sheen` keyframe. Only renders for the
 * primary variant (gradient background), since on ghost / danger
 * surfaces it would read as a glitch rather than premium polish.
 */
function ButtonSheen() {
  const t = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        // Long hold off-screen left, then quick sweep, then long hold off-screen right.
        Animated.timing(t, {
          toValue: 0.8,
          duration: 6800,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
        Animated.timing(t, {
          toValue: 1,
          duration: 1000,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(t, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [t, reduced]);

  if (reduced) return null;

  const translateX = t.interpolate({
    inputRange: [0, 0.8, 1],
    outputRange: [-220, -220, 220],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: -10,
        bottom: -10,
        width: 80,
        transform: [{ translateX }, { skewX: "-20deg" }],
      }}
    >
      <LinearGradient
        colors={["transparent", "rgba(255,255,255,0.30)", "transparent"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ flex: 1 }}
      />
    </Animated.View>
  );
}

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
  /**
   * Override the VoiceOver / TalkBack label. Defaults to the button
   * text when `children` is a plain string — every consumer already
   * passes a string so the default covers the common case.
   */
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

/**
 * Primary buttons use the 3-stop brand gradient (cyan → cobalt →
 * purple) per the new Claude Design system. Ghost / danger variants
 * are translucent surfaces with tinted borders. All variants use the
 * inner-View pattern so NativeWind's Pressable interop never drops
 * `flexDirection: row` mid-build.
 */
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
  const handlePress = () => {
    if (loading || disabled) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPress?.();
  };

  const resolvedLabel =
    accessibilityLabel ?? (typeof children === "string" ? children : undefined);

  if (variant === "primary") {
    return (
      <Pressable
        onPress={handlePress}
        disabled={disabled || loading}
        accessibilityRole="button"
        accessibilityLabel={resolvedLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
        style={({ pressed }) => [
          {
            opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
            transform: [{ scale: pressed ? 0.98 : 1 }],
            borderRadius: 999,
            overflow: "hidden",
            alignSelf: fullWidth ? "stretch" : "flex-start",
            shadowColor: colors.cyanBright,
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.3,
            shadowRadius: 20,
            elevation: 8,
          },
          style,
        ]}
      >
        <LinearGradient
          colors={[
            gradients.buttonPrimary[0],
            gradients.buttonPrimary[1],
            gradients.buttonPrimary[2],
          ]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            paddingVertical: 12,
            paddingHorizontal: 18,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            minHeight: 44,
            overflow: "hidden",
          }}
        >
          {!loading && !disabled && <ButtonSheen />}
          {loading ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <>
              {icon && <Icon name={icon} size={18} color="#FFFFFF" />}
              <Text
                style={{
                  color: "#FFFFFF",
                  fontWeight: "600",
                  fontSize: 14,
                  fontFamily: "Inter_600SemiBold",
                  letterSpacing: -0.1,
                }}
              >
                {children}
              </Text>
              {iconRight && <Icon name={iconRight} size={18} color="#FFFFFF" />}
            </>
          )}
        </LinearGradient>
      </Pressable>
    );
  }

  // ghost / danger
  const isDanger = variant === "danger";
  const tone = isDanger ? colors.danger : colors.textPrimary;
  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={resolvedLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
      style={({ pressed }) => [
        {
          opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
          borderRadius: 999,
          backgroundColor: isDanger ? "rgba(255,77,77,0.10)" : "rgba(20,23,31,0.55)",
          borderWidth: 1,
          borderColor: isDanger ? "rgba(255,77,77,0.30)" : "#3A4150",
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
        }}
      >
        {loading ? (
          <ActivityIndicator color={tone} size="small" />
        ) : (
          <>
            {icon && <Icon name={icon} size={18} color={tone} />}
            <Text
              style={{
                color: tone,
                fontWeight: "600",
                fontSize: 14,
                fontFamily: "Inter_600SemiBold",
                letterSpacing: -0.1,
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
