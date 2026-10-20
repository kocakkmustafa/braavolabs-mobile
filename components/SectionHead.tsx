import { Pressable, Text, View } from "react-native";
import { useTheme } from "../lib/useTheme";

interface SectionHeadProps {
  title: string;
  /** Right-aligned action label (e.g. "View all"). */
  action?: string;
  onAction?: () => void;
}

/** Compact section label and optional accent action link. */
export function SectionHead({ title, action, onAction }: SectionHeadProps) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 4,
        paddingVertical: 12,
        paddingBottom: 12,
      }}
    >
      <Text
        style={{
          fontFamily: "Inter_600SemiBold",
          fontWeight: "600",
          fontSize: 14,
          color: colors.textSecondary,
          letterSpacing: 0,
          flexShrink: 1,
        }}
      >
        {title}
      </Text>
      {action && (
        <Pressable accessibilityRole="button" accessibilityLabel={action}
          disabled={!onAction} accessibilityState={{ disabled: !onAction }}
          style={{ minWidth: 48, minHeight: 48, justifyContent: "center" }} onPress={onAction}>
          <Text
            style={{
              fontSize: 12,
              color: colors.cyanLight,
              fontWeight: "600",
              fontFamily: "Inter_600SemiBold",
            }}
          >
            {action}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
