import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

interface HelmetLogoProps {
  size?: number;
  /** Show the radial blue glow halo. Default: true. */
  glow?: boolean;
}

/**
 * The Braavo brand mark — a stylised knight-helmet sentinel rendered
 * in hammered gunmetal silver with cyan→cobalt rim light. Direct port
 * of the SVG from the design bundle (components/braavo-components.jsx).
 *
 * Use sizes 28 / 56 / 108 — calibrated against the design's screens
 * (header logo, login mark, splash hero respectively).
 */
export function HelmetLogo({ size = 48, glow = true }: HelmetLogoProps) {
  return (
    <View
      style={{
        width: size,
        height: size,
        position: "relative",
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
            // RN can't blur a backgroundColor in place; the radial-gradient
            // we want is approximated with a translucent disc. The Svg
            // below provides the highlight detail, which is what reads.
            opacity: 0.6,
          }}
        />
      )}
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Defs>
          <LinearGradient id="helmet-metal" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#c8ced6" />
            <Stop offset="40%" stopColor="#6b7280" />
            <Stop offset="100%" stopColor="#2d3340" />
          </LinearGradient>
          <LinearGradient id="helmet-rim" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor="#60A5FA" />
            <Stop offset="100%" stopColor="#3B82F6" />
          </LinearGradient>
        </Defs>
        {/* helmet silhouette — geometric warrior */}
        <Path
          d="M24 5 L36 11 L38 22 L36 33 L31 39 L24 41 L17 39 L12 33 L10 22 L12 11 Z"
          fill="url(#helmet-metal)"
          stroke="url(#helmet-rim)"
          strokeWidth={0.7}
        />
        {/* visor slit */}
        <Rect x="14" y="20" width="20" height="3" fill="#050810" opacity={0.85} />
        {/* top crest ridge */}
        <Path d="M24 5 L24 19" stroke="#2d3340" strokeWidth={1.2} opacity={0.6} />
        {/* hammered facets */}
        <Path
          d="M12 11 L17 14 M36 11 L31 14 M14 28 L20 30 M34 28 L28 30"
          stroke="#c8ced6"
          strokeWidth={0.4}
          opacity={0.4}
        />
        {/* rim highlight */}
        <Path
          d="M10 22 L12 11 L24 5 L36 11 L38 22"
          stroke="url(#helmet-rim)"
          strokeWidth={1}
          fill="none"
          opacity={0.7}
        />
      </Svg>
    </View>
  );
}
