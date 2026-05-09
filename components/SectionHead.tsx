import { Pressable, Text, View } from "react-native";
import { colors } from "../lib/theme";

interface SectionHeadProps {
  title: string;
  /** Right-aligned action label (e.g. "View all"). */
  action?: string;
  onAction?: () => void;
}

/** Uppercase section label + optional cyan action link on the right. */
export function SectionHead({ title, action, onAction }: SectionHeadProps) {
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
          fontFamily: "SpaceGrotesk_700Bold",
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
