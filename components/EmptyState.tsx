import { Text, View } from "react-native";
import { Icon } from "./Icon";
import { Button } from "./Button";
import { useTheme } from "../lib/useTheme";

interface EmptyStateProps {
  icon?: string;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  /**
   * Optional second CTA (ghost variant) shown beneath the primary.
   * Used for "next step" flows e.g. primary = Subscribe, secondary
   * = "Open web dashboard".
   */
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

/**
 * Quiet empty state with a semantic icon, explanation and optional actions.
 */
export function EmptyState({
  icon = "auto_awesome",
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
}: EmptyStateProps) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignItems: "center",
        paddingVertical: 60,
        paddingHorizontal: 24,
      }}
    >
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 22,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.selected,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          marginBottom: 20,
        }}
      >
        <Icon name={icon} size={36} color={colors.cyanLight} />
      </View>
      <Text
        style={{
          fontSize: 18,
          fontWeight: "700",
          color: colors.textPrimary,
          fontFamily: "Inter_700Bold",
          letterSpacing: -0.3,
          textAlign: "center",
          marginBottom: 8,
        }}
      >
        {title}
      </Text>
      {description && (
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            textAlign: "center",
            lineHeight: 20,
            maxWidth: 260,
            fontFamily: "Inter_400Regular",
          }}
        >
          {description}
        </Text>
      )}
      {actionLabel && onAction && (
        <View style={{ marginTop: 20, alignItems: "center", gap: 8 }}>
          <Button onPress={onAction}>{actionLabel}</Button>
          {secondaryActionLabel && onSecondaryAction && (
            <Button onPress={onSecondaryAction} variant="ghost">
              {secondaryActionLabel}
            </Button>
          )}
        </View>
      )}
    </View>
  );
}
