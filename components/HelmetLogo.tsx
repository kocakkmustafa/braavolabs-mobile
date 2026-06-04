import { View, Image } from "react-native";

interface HelmetLogoProps {
  size?: number;
  /** Show the radial blue glow halo. Default: true. */
  glow?: boolean;
}

/**
 * The Braavo brand mark — the official forged-iron sentinel emblem (the same
 * asset used as the app icon and on braavolabs.com), rendered as an image so
 * the in-app logo matches the brand 1:1. Previously this drew a separate
 * stylised SVG helmet, which did NOT match the real emblem — replaced.
 *
 * Use sizes 28 / 56 / 108 (header logo, login mark, splash hero).
 */
export function HelmetLogo({ size = 48, glow = true }: HelmetLogoProps) {
  return (
    <View
      style={{
        width: size,
        height: size,
        position: "relative",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {glow && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: -size * 0.3,
            left: -size * 0.3,
            right: -size * 0.3,
            bottom: -size * 0.3,
            borderRadius: size,
            backgroundColor: "rgba(59,130,246,0.3)",
            opacity: 0.6,
          }}
        />
      )}
      <Image
        source={require("../assets/icon.png")}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        resizeMode="cover"
      />
    </View>
  );
}
