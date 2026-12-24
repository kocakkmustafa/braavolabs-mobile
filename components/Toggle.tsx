import { AnimatedView } from "./NativeAnimated";
import { useEffect, useRef } from "react";
import { Animated, Pressable } from "react-native";
import * as Haptics from "expo-haptics";
import { useTheme } from "../lib/useTheme";
import { useLocale, useT } from "../lib/i18n";
import { layoutIsRtl } from "../lib/layoutDirection";
import { useReducedMotion } from "../lib/useReducedMotion";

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
  const reduced = useReducedMotion();
  const rtl = layoutIsRtl(useLocale());
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    if (reduced) {
      anim.stopAnimation();
      anim.setValue(value ? 1 : 0);
      return;
    }
    const transition = Animated.timing(anim, {
      toValue: value ? 1 : 0,
      duration: 200,
      // The interpolated value drives `translateX` on the knob, which
      // IS a transform — running it on the native driver keeps the
      // animation off the JS thread so it can't stall under load.
      useNativeDriver: true,
    });
    transition.start();
    return () => transition.stop();
  }, [value, anim, reduced]);

  const knobX = anim.interpolate({
    inputRange: [0, 1],
    // The knob rests at the reading edge, so in right-to-left it travels the other way.
    outputRange: rtl ? [-2, -20] : [2, 20],
  });

  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        if (disabled) return;
        Haptics.selectionAsync().catch(() => {});
        onValueChange(!value);
      }}
      style={{ opacity: disabled ? 0.5 : 1, minWidth: 48, minHeight: 48, justifyContent: "center", alignItems: "center" }}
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
            start: 0,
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
