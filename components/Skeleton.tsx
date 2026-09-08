import { AnimatedView } from "./NativeAnimated";
import { useTheme } from "../lib/useTheme";
import { useEffect, useRef } from "react";
import { Animated, DimensionValue, ViewStyle } from "react-native";
import { useReducedMotion } from "../lib/useReducedMotion";

interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: ViewStyle;
}

/** Shimmering placeholder — equivalent of `.animate-shimmer` on web. */
export function Skeleton({ width = "100%", height = 16, radius = 8, style }: SkeletonProps) {
  const { colors } = useTheme();
  const opacity = useRef(new Animated.Value(0.3)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.7,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.3,
          duration: 750,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reduced]);

  return (
    <AnimatedView
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: colors.outlineVariant,
          opacity,
        },
        style,
      ]}
    />
  );
}
