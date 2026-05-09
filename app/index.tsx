import { useEffect, useRef } from "react";
import { Redirect } from "expo-router";
import { Animated, Easing, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useAppStore } from "../lib/store";
import { colors, gradients } from "../lib/theme";
import { HelmetLogo } from "../components/HelmetLogo";
import { MeshBackground } from "../components/MeshBackground";

/**
 * Splash screen — pulsing radial cobalt halo behind a 108px helmet,
 * "BRAAVO" wordmark in a brand gradient, "AUTONOMOUS OPERATIONS"
 * caption + a thin animated gradient bar. Once the auth state has
 * hydrated, declaratively redirects to /(tabs) or /(auth)/login.
 */
export default function Index() {
  const hydrated = useAppStore((s) => s.hydrated);
  const token = useAppStore((s) => s.token);

  const haloPulse = useRef(new Animated.Value(0)).current;
  const barShift = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(haloPulse, {
          toValue: 1,
          duration: 1500,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(haloPulse, {
          toValue: 0,
          duration: 1500,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    ).start();
    Animated.loop(
      Animated.timing(barShift, {
        toValue: 1,
        duration: 2000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    ).start();
  }, [haloPulse, barShift]);

  if (hydrated) {
    return <Redirect href={token ? "/(tabs)" : "/(auth)/login"} />;
  }

  const haloOpacity = haloPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 0.7],
  });
  const haloScale = haloPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1.05],
  });
  const barTranslate = barShift.interpolate({
    inputRange: [0, 1],
    outputRange: [-120, 120],
  });

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.voidBase,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <MeshBackground />

      <View style={{ alignItems: "center", gap: 28, zIndex: 1 }}>
        {/* Halo + helmet */}
        <View style={{ alignItems: "center", justifyContent: "center" }}>
          <Animated.View
            style={{
              position: "absolute",
              width: 220,
              height: 220,
              borderRadius: 110,
              backgroundColor: colors.cobaltGlow,
              opacity: haloOpacity,
              transform: [{ scale: haloScale }],
            }}
          />
          <HelmetLogo size={108} glow={false} />
        </View>

        {/* Wordmark — flat brand cyan in lieu of gradient text on RN */}
        <View style={{ alignItems: "center" }}>
          <Text
            style={{
              fontSize: 36,
              letterSpacing: -1.4,
              color: colors.cyanLight,
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
            }}
          >
            BRAAVO
          </Text>
          <Text
            style={{
              fontSize: 11,
              color: colors.textMuted,
              letterSpacing: 1.5,
              textTransform: "uppercase",
              marginTop: 4,
              fontFamily: "Inter_500Medium",
            }}
          >
            Autonomous Operations
          </Text>
        </View>

        {/* Animated gradient bar */}
        <View
          style={{
            width: 120,
            height: 3,
            borderRadius: 999,
            overflow: "hidden",
            backgroundColor: "rgba(255,255,255,0.05)",
          }}
        >
          <Animated.View
            style={{
              width: 240,
              height: 3,
              transform: [{ translateX: barTranslate }],
            }}
          >
            <LinearGradient
              colors={[
                "transparent",
                gradients.brand[0],
                gradients.brand[1],
                gradients.brand[2],
                "transparent",
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ width: "100%", height: "100%" }}
            />
          </Animated.View>
        </View>
      </View>
    </View>
  );
}
