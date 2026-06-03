import { Text, View } from "react-native";
import { Icon } from "./Icon";
import { Button } from "./Button";
import { colors } from "../lib/theme";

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
 * Soft-glow empty state — rounded icon square in cyan tint,
 * headline + description + optional CTA. Mirrors the design's
 * EmptyState pattern.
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
          backgroundColor: "rgba(59,130,246,0.06)",
          borderWidth: 1,
          borderColor: "rgba(59,130,246,0.12)",
          marginBottom: 20,
          shadowColor: colors.cyanBright,
          shadowOpacity: 0.18,
          shadowRadius: 32,
          shadowOffset: { width: 0, height: 0 },
          elevation: 6,
        }}
      >
        <Icon name={icon} size={36} color={colors.cyanLight} />
      </View>
      <Text
        style={{
          fontSize: 18,
          fontWeight: "700",
          color: colors.textPrimary,
          fontFamily: "SpaceGrotesk_700Bold",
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
