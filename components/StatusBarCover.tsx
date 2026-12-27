import { Platform, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/useTheme";

/**
 * Android draws the app under a clear status bar. At large text the header of a page scrolls with it, so the words would
 * run behind the clock: the page ends below the status bar instead. iPhone fades them by itself.
 */
export function StatusBarCover() {
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  if (Platform.OS !== "android" || fontScale < 1.5) return null;
  return (
    <View
      testID="status-bar-cover"
      pointerEvents="none"
      accessible={false}
      style={{ position: "absolute", top: 0, left: 0, right: 0, height: top, backgroundColor: colors.background }}
    />
  );
}
