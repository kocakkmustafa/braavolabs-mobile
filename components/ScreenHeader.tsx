import { Text, View } from "react-native";
import { colors } from "../lib/theme";

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}

/**
 * Standard screen header — gradient-styled title + muted subtitle, with
 * an optional right-aligned action slot. Mirrors the dashboard's
 * "Command Center / Monitor your AI companies in real-time" header.
 */
export function ScreenHeader({ title, subtitle, right }: ScreenHeaderProps) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "space-between",
        marginBottom: 24,
        gap: 12,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
            fontSize: 24,
            color: colors.primary,
            letterSpacing: -0.5,
          }}
        >
          {title}
        </Text>
        {subtitle && (
          <Text
            style={{
              fontSize: 13,
              color: colors.outline,
              marginTop: 4,
              fontFamily: "Inter_400Regular",
            }}
          >
            {subtitle}
          </Text>
        )}
      </View>
      {right}
    </View>
  );
}
