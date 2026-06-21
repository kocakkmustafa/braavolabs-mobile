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
    bg: "rgba(59,130,246,0.10)",
    border: "rgba(59,130,246,0.25)",
    text: "#60A5FA",
  },
  purple: {
    bg: "rgba(125,211,252,0.10)",
    border: "rgba(125,211,252,0.25)",
    text: "#7DD3FC",
  },
  amber: {
    bg: "rgba(255,122,26,0.10)",
    border: "rgba(255,122,26,0.30)",
    text: "#FF7A1A",
  },
  // NOTE: "green" is a legacy tone NAME only — it renders arc-blue
  // (#3B82F6), NOT green. FORGE has no green: ok/done reads as arc-blue.
  // Kept for back-compat with existing callers; prefer mapping
  // success/approved states to this tone for the correct arc-blue output.
  green: {
    bg: "rgba(59,130,246,0.10)",
    border: "rgba(59,130,246,0.25)",
    text: "#3B82F6",
  },
  red: {
    bg: "rgba(255,77,77,0.10)",
    border: "rgba(255,77,77,0.30)",
    text: "#FF4D4D",
  },
  muted: {
    bg: "rgba(20,23,31,0.55)",
    border: "#232833",
    text: "#9AA3B2",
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
