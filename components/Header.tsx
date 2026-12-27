import { ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HelmetLogo } from "./HelmetLogo";
import { StatusDot } from "./StatusDot";
import { useTheme } from "../lib/useTheme";

interface HeaderProps {
  title: string;
  subtitle?: string;
  /** Render the small helmet logo before the title (Command Center). */
  showLogo?: boolean;
  /** Show a pulsing live dot before the subtitle (refresh indicator). */
  live?: boolean;
  /** Right-aligned slot — usually a profile button or count badge. */
  trailing?: ReactNode;
  /** Full-width, scroll-hosted layout; opt in only where the screen supports it. */
  expanded?: boolean;
  /** Expanded: the text size at which the longest word of the title still stands on one line. */
  titleScale?: number;
}

/**
 * Standard page header for tab screens. Pads top to the device's
 * safe area + a generous gap so the title sits comfortably below the
 * dynamic island.
 */
export function Header({ title, subtitle, showLogo, live, trailing, expanded = false, titleScale }: HeaderProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (expanded) {
    return (
      <View style={{ paddingTop: insets.top + 14, paddingBottom: 12 }}>
        <View
          style={{
            minHeight: 44,
            paddingStart: 68,
            paddingEnd: 20,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          {showLogo && <HelmetLogo size={28} glow={false} />}
          {trailing}
        </View>
        <View style={{ paddingHorizontal: 20, marginTop: 12 }}>
          <Text
            maxFontSizeMultiplier={titleScale}
            style={{
              fontFamily: "Inter_700Bold",
              fontWeight: "700",
              fontSize: 26,
              color: colors.textPrimary,
              letterSpacing: -0.5,
              textAlign: Platform.OS === "web" ? undefined : "left",
            }}
          >
            {title}
          </Text>
          {subtitle && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              {live && <StatusDot status="running" ping size={6} />}
              <Text
                style={{
                  flex: 1,
                  fontSize: 12,
                  color: colors.textMuted,
                  fontFamily: "Inter_400Regular",
                  textAlign: Platform.OS === "web" ? undefined : "left",
                }}
              >
                {subtitle}
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  }
  return (
    <View
      style={{
        paddingTop: insets.top + 14,
        // The v2 shell renders a 44pt floating menu button on the leading
        // edge, ON TOP of every screen (it is a sibling of <Slot/>). Without
        // this inset it covers the first glyphs of the title — and the helmet
        // logo on Dashboard entirely.
        // LOGICAL, not physical: under RTL the button moves to the right edge,
        // so a `paddingLeft` here would reserve the wrong side and leave the
        // title exposed to it.
        paddingStart: 68,
        paddingEnd: 20,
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
            // Two lines, not one: at accessibility text sizes a single line
            // turned "Befehlszentrale" into "Bef…" — a page title the user
            // cannot read at all. Wrapping costs a little vertical space;
            // truncating costs the meaning.
            numberOfLines={2}
            style={{
              fontFamily: "Inter_700Bold",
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
