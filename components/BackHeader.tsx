import { ReactNode } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackButton } from "./BackButton";
import { colors } from "../lib/theme";

interface BackHeaderProps {
  /** Either a string or a custom React node (e.g. icon + text). */
  title?: string | ReactNode;
  /** Right-aligned slot — usually a "more" menu button. */
  trailing?: ReactNode;
  onBack?: () => void;
}

/**
 * Detail-screen header: BackButton + (optional) title + (optional)
 * trailing slot. Direct port of the design's `BackHeader`.
 */
export function BackHeader({ title, trailing, onBack }: BackHeaderProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top + 8,
        paddingHorizontal: 12,
        paddingBottom: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <BackButton onPress={onBack} />
      <View style={{ flex: 1 }}>
        {typeof title === "string" ? (
          <Text
            numberOfLines={1}
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
              fontSize: 20,
              color: colors.textPrimary,
              letterSpacing: -0.4,
            }}
          >
            {title}
          </Text>
        ) : (
          title
        )}
      </View>
      {trailing}
    </View>
  );
}
