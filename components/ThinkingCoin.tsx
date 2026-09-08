import { AnimatedImage } from "./NativeAnimated";
import { useEffect, useRef } from "react";
import { Animated, Easing } from "react-native";

/** Decorative coin: only its face turns; the mascot never transforms. */
export function ThinkingCoin({ animate, size = 24 }: { animate: boolean; size?: number }) {
  const turn = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    turn.setValue(0);
    if (!animate) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(turn, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.delay(500),
    ]));
    loop.start();
    return () => {
      loop.stop();
      turn.stopAnimation();
      turn.setValue(0);
    };
  }, [animate, turn]);

  return (
    <AnimatedImage
      source={require("../assets/brand/coin-front-a.png")}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      resizeMode="contain"
      style={{
        width: size,
        height: size,
        transform: [{ perspective: 400 }, { rotateY: animate ? turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) : "0deg" }],
      }}
    />
  );
}
