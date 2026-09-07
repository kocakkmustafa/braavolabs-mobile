import { useMemo } from "react";
import { useColorScheme } from "react-native";
import { useAppearanceStore } from "./appearanceStore";
import { getPalette, getGradients, getStatusStyles, getActionColors, resolveAppearance } from "./palette";

/** Subscribe instead of importing a static palette into a screen or StyleSheet. */
export function useTheme() {
  const preference = useAppearanceStore((state) => state.preference);
  const system = useColorScheme();
  const mode = resolveAppearance(preference, system);
  return useMemo(() => ({
    colors: getPalette(mode), gradients: getGradients(mode),
    statusStyles: getStatusStyles(mode), actionColors: getActionColors(mode),
    mode, isDark: mode === "dark",
  }), [mode]);
}
