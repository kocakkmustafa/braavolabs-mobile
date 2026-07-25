import { ReactNode } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HelmetLogo } from "./HelmetLogo";
import { StatusDot } from "./StatusDot";
import { colors } from "../lib/theme";

interface HeaderProps {
  title: string;
  subtitle?: string;
  /** Render the small helmet logo before the title (Command Center). */
  showLogo?: boolean;
  /** Show a pulsing live dot before the subtitle (refresh indicator). */
  live?: boolean;
  /** Right-aligned slot — usually a profile button or count badge. */
  trailing?: ReactNode;
}

/**
 * Standard page header for tab screens. Pads top to the device's
 * safe area + a generous gap so the title sits comfortably below the
 * dynamic island.
 */
export function Header({ title, subtitle, showLogo, live, trailing }: HeaderProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top + 14,
        // The v2 shell renders a 44pt floating menu button at top-left, ON TOP
        // of every screen (it is a sibling of <Slot/>). Without this leading
        // inset it covers the first glyphs of the title — and the helmet logo
        // on Dashboard entirely.
        paddingLeft: 68,
        paddingRight: 20,
        paddingBottom: 12,
        flexDirection: "row",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 12,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          flex: 1,
          minWidth: 0,
        }}
      >
        {showLogo && <HelmetLogo size={28} glow={false} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
              fontSize: 26,
              color: colors.textPrimary,
              letterSpacing: -0.5,
            }}
          >
            {title}
          </Text>
          {subtitle && (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                marginTop: 2,
              }}
            >
              {live && <StatusDot status="running" ping size={6} />}
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textMuted,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {subtitle}
              </Text>
            </View>
          )}
        </View>
      </View>
      {trailing}
    </View>
  );
}
