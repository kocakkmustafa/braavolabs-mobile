import { AnimatedView } from "./NativeAnimated";
import { useEffect, useRef } from "react";
import { Animated, Pressable } from "react-native";
import * as Haptics from "expo-haptics";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";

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
 * Native-feeling switch with a flat, high-contrast track.
 */
export function Toggle({ value, onValueChange, disabled, accessibilityLabel }: ToggleProps) {
  const { colors } = useTheme();
  const t = useT();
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
      {/* Track preserves the existing switch geometry. */}
      <AnimatedView
        style={{
          width: 44,
          height: 26,
          borderRadius: 13,
          overflow: "hidden",
          backgroundColor: value ? colors.buttonPrimary : colors.outlineVariant,
        }}
      >
        <AnimatedView
          style={{
            position: "absolute",
            top: 2,
            width: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: value ? colors.onPrimary : colors.surface,
            transform: [{ translateX: knobX }],
          }}
        />
      </AnimatedView>
    </Pressable>
  );
}
