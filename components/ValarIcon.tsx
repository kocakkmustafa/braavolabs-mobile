import { View } from "react-native";
import { Svg, Path } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "../lib/useTheme";

/** M1 grid helmet (48 grid, evenodd) from the Ilık Grafit design system. */
export const VALAR_HELMET_PATH =
  "M11 40V22C11 12.5 17 6 24 6C31 6 37 12.5 37 22V40ZM14 18.5H34V22H14ZM17 26.5H19.6V35.5H17ZM22.7 26.5H25.3V35.5H22.7ZM28.4 26.5H31V35.5H28.4Z";
export const VALAR_COLLAR_PATH = "M10 42H38V45.5H10Z";

interface ValarIconProps {
  size?: number;
  /** Draw the helmet on the soft gold→lavender tile. */
  tile?: boolean;
}

/** Valar (lead agent) mark. Decorative: callers label the surrounding control. */
export function ValarIcon({ size = 28, tile = false }: ValarIconProps) {
  const { colors, isDark } = useTheme();
  const glyph = (
    <Svg width={tile ? size * 0.58 : size} height={tile ? size * 0.58 : size} viewBox="0 0 48 48" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d={VALAR_HELMET_PATH} fill={colors.textPrimary} fillRule="evenodd" />
      <Path d={VALAR_COLLAR_PATH} fill={colors.textPrimary} fillOpacity={0.55} />
    </Svg>
  );
  if (!tile) return glyph;
  const alpha = isDark ? 0.22 : 0.3;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, overflow: "hidden" }}>
      <LinearGradient
        colors={[`rgba(217,178,110,${alpha})`, `rgba(197,182,230,${alpha})`]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
      >
        {glyph}
      </LinearGradient>
    </View>
  );
}
