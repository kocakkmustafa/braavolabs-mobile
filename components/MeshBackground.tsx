import { useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useReducedMotion } from "../lib/useReducedMotion";

/**
 * Three soft radial gradients (cyan, purple, cyan) drifting slowly —
 * matches `.bv-mesh` from the design's globals.css. The drift is
 * subtle (20s loop, ±6% translate on the SVG layer) so the page
 * feels alive without distracting from content. Honors
 * `prefers-reduced-motion` by letting the device's accessibility
 * setting skip the animation (RN respects this for
 * useNativeDriver-backed animations on iOS 13+).
 */
export function MeshBackground() {
  const drift = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, {
          toValue: 1,
          duration: 20000,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(drift, {
          toValue: 0,
          duration: 20000,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [drift, reduced]);

  const translateX = drift.interpolate({
    inputRange: [0, 1],
    outputRange: [-12, 12],
  });
  const translateY = drift.interpolate({
    inputRange: [0, 1],
    outputRange: [-8, 8],
  });

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 0,
        overflow: "hidden",
      }}
    >
      <Animated.View
        style={{
          position: "absolute",
          top: -20,
          left: -20,
          right: -20,
          bottom: -20,
          transform: [{ translateX }, { translateY }],
        }}
      >
        <Svg
          width="100%"
          height="100%"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
        >
          <Defs>
            <RadialGradient id="cyanA" cx="10%" cy="20%" rx="80%" ry="60%">
              <Stop offset="0%" stopColor="#3B82F6" stopOpacity={0.10} />
              <Stop offset="100%" stopColor="#3B82F6" stopOpacity={0} />
            </RadialGradient>
            {/* Steel blob (theme token #232833 — FORGE has no purple; the
                "purpleA" id is legacy). */}
            <RadialGradient id="purpleA" cx="90%" cy="80%" rx="60%" ry="80%">
              <Stop offset="0%" stopColor="#232833" stopOpacity={0.20} />
              <Stop offset="100%" stopColor="#232833" stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="cyanCenter" cx="50%" cy="50%" rx="40%" ry="40%">
              <Stop offset="0%" stopColor="#3B82F6" stopOpacity={0.04} />
              <Stop offset="100%" stopColor="#3B82F6" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill="url(#cyanA)" />
          <Rect x="0" y="0" width="100" height="100" fill="url(#purpleA)" />
          <Rect x="0" y="0" width="100" height="100" fill="url(#cyanCenter)" />
        </Svg>
      </Animated.View>
    </View>
  );
}
