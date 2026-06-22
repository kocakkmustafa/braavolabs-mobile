import { useEffect, useRef } from "react";
import { Animated, Pressable } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { colors } from "../lib/theme";
import { t } from "../lib/i18n";

interface ToggleProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  /**
   * Optional accessibility label — exposed to VoiceOver / TalkBack as
   * the switch's name. Defaults to "Toggle" so the control is at
   * least nameable; callers should override with the underlying
   * setting (e.g. "Approvals push notifications").
   */
  accessibilityLabel?: string;
}

/**
 * Native-feeling switch — gradient track when on, white knob, brand
 * cyan glow shadow when active. Mirrors `.bv-toggle` from the design.
 */
export function Toggle({ value, onValueChange, disabled, accessibilityLabel }: ToggleProps) {
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: value ? 1 : 0,
      duration: 200,
      // The interpolated value drives `translateX` on the knob, which
      // IS a transform — running it on the native driver keeps the
      // animation off the JS thread so it can't stall under load.
      useNativeDriver: true,
    }).start();
  }, [value, anim]);

  const knobX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [2, 20],
  });

  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        Haptics.selectionAsync();
        onValueChange(!value);
      }}
      style={{ opacity: disabled ? 0.5 : 1 }}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel ?? t("common.toggle")}
    >
      {/* Track — when ON, gradient cyan→cobalt with glow shadow. */}
      <Animated.View
        style={{
          width: 44,
          height: 26,
          borderRadius: 13,
          overflow: "hidden",
          backgroundColor: value ? "transparent" : "rgba(255,255,255,0.10)",
          shadowColor: colors.cyanBright,
          shadowOpacity: value ? 0.3 : 0,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 0 },
          elevation: value ? 6 : 0,
        }}
      >
        {value && (
          <LinearGradient
            colors={[colors.cyanBright, colors.cobaltGlow]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
          />
        )}
        <Animated.View
          style={{
            position: "absolute",
            top: 2,
            width: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: "#fff",
            transform: [{ translateX: knobX }],
            shadowColor: "#000",
            shadowOpacity: 0.3,
            shadowRadius: 3,
            shadowOffset: { width: 0, height: 1 },
          }}
        />
      </Animated.View>
    </Pressable>
  );
}
