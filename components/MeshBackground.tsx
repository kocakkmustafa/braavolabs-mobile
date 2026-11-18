import { View } from "react-native";
import { useTheme } from "../lib/useTheme";

/** Quiet, flat canvas; kept as the shared background entry point. */
export function MeshBackground() {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      accessible={false}
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 0,
        backgroundColor: colors.background,
      }}
    />
  );
}
