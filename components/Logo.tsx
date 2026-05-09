import { View, Text } from "react-native";
import { HelmetLogo } from "./HelmetLogo";
import { colors } from "../lib/theme";

interface LogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
}

/**
 * Brand mark — knight helmet (HelmetLogo) optionally followed by the
 * BRAAVO wordmark. Wordmark renders in a flat brand-cyan; on screens
 * that need a literal gradient (Splash), use HelmetLogo + a custom
 * gradient text component directly.
 */
export function Logo({ size = "md", showWordmark = true }: LogoProps) {
  const dim = size === "sm" ? 28 : size === "md" ? 40 : 56;
  const fontSize = size === "sm" ? 13 : size === "md" ? 16 : 22;

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <HelmetLogo size={dim} glow={size === "lg"} />
      {showWordmark && (
        <Text
          style={{
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
            fontSize,
            letterSpacing: -0.4,
            color: colors.cyanLight,
          }}
        >
          BRAAVO
        </Text>
      )}
    </View>
  );
}
