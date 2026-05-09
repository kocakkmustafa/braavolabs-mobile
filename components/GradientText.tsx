import { Text, TextProps } from "react-native";
import { gradients } from "../lib/theme";
import { ReactNode } from "react";

interface GradientTextProps extends TextProps {
  children: ReactNode;
  /** Stops; defaults to the brand text gradient. */
  colors?: readonly string[];
}

/**
 * Renders the middle gradient stop as a flat colour. We deliberately
 * avoid `@react-native-masked-view` here to keep dependencies tight —
 * the visual loss is small (still on-brand), and we keep `gradient-text`
 * available as a real gradient for headlines that need it (use
 * <LinearGradient> + <MaskedView> there if/when added).
 */
export function GradientText({ children, colors: stops, style, ...rest }: GradientTextProps) {
  const palette = stops ?? gradients.text;
  const flat = palette[Math.floor(palette.length / 2)] ?? gradients.text[1];
  return (
    <Text {...rest} style={[{ color: flat }, style]}>
      {children}
    </Text>
  );
}
