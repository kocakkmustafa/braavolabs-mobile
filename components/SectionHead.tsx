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
          textTransform: "uppercase",
          letterSpacing: 1.2,
        }}
      >
        {title}
      </Text>
      {action && (
        <Pressable hitSlop={8} onPress={onAction}>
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
