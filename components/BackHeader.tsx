import { ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackButton } from "./BackButton";
import { DRAWER_BUTTON_INSET, useDrawerChrome } from "./DrawerHost";
import { useTheme } from "../lib/useTheme";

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
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // A DrawerHost floats its hamburger over this row. The button is
  // absolutely positioned, so it does not push the title — it paints ON TOP
  // of it. In LTR that stays invisible (a left-aligned title never reaches
  // the trailing-edge button), but in RTL the title flows straight into it:
  // Arabic "الإعدادات" rendered with its middle hidden behind the button
  // and its tail poking out the far side (seen live 2026-07-26). Reserving
  // the footprint on the logical edge fixes both directions at once — and
  // makes long titles at accessibility sizes ellipsize cleanly instead of
  // sliding under the button.
  const chrome = useDrawerChrome();
  const reserve =
    chrome?.side === "right"
      ? { paddingEnd: DRAWER_BUTTON_INSET }
      : chrome?.side === "left"
        ? { paddingStart: DRAWER_BUTTON_INSET }
        : null;
  return (
    <View
      style={{
        paddingTop: insets.top + 8,
        paddingHorizontal: 12,
        paddingBottom: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        ...reserve,
      }}
    >
      <BackButton onPress={onBack} />
      <View style={{ flex: 1 }}>
        {typeof title === "string" ? (
          <Text
            numberOfLines={1}
            style={{
              textAlign: Platform.OS === "web" ? undefined : "left",
              fontFamily: "Inter_700Bold",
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
