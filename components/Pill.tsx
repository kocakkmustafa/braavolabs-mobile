import { ReactNode } from "react";
import { Text, View, ViewStyle } from "react-native";

export type PillTone = "cyan" | "purple" | "amber" | "green" | "red" | "muted";

interface PillProps {
  children: ReactNode;
  tone?: PillTone;
  /** Rendered inside the pill before children — usually an Icon. */
  leading?: ReactNode;
  style?: ViewStyle;
}

const TONE: Record<
  PillTone,
  { bg: string; border: string; text: string }
> = {
  cyan: {
    bg: "rgba(0,209,255,0.10)",
    border: "rgba(0,209,255,0.25)",
    text: "#a4e6ff",
  },
  purple: {
    bg: "rgba(109,17,173,0.18)",
    border: "rgba(192,132,252,0.25)",
    text: "#e0b6ff",
  },
  amber: {
    bg: "rgba(251,191,36,0.10)",
    border: "rgba(251,191,36,0.25)",
    text: "#fbbf24",
  },
  green: {
    bg: "rgba(52,211,153,0.10)",
    border: "rgba(52,211,153,0.25)",
    text: "#34d399",
  },
  red: {
    bg: "rgba(248,113,113,0.10)",
    border: "rgba(248,113,113,0.25)",
    text: "#f87171",
  },
  muted: {
    bg: "rgba(255,255,255,0.04)",
    border: "rgba(255,255,255,0.08)",
    text: "#859399",
  },
};

/**
 * Capsule label — uppercase, bordered, tinted. The tone determines
 * background + border + text colour together. Mirrors `.bv-pill-*`
 * from braavo.css.
 */
export function Pill({ children, tone = "cyan", leading, style }: PillProps) {
  const t = TONE[tone];
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 999,
          backgroundColor: t.bg,
          borderWidth: 1,
          borderColor: t.border,
          alignSelf: "flex-start",
        },
        style,
      ]}
    >
      {leading}
      <Text
        style={{
          color: t.text,
          fontSize: 11,
          fontWeight: "600",
          fontFamily: "Inter_600SemiBold",
          letterSpacing: 0.4,
          textTransform: "uppercase",
        }}
      >
        {children}
      </Text>
    </View>
  );
}
