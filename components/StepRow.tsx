import { Text, View } from "react-native";
import { Icon } from "./Icon";
import { StatusDot } from "./StatusDot";
import { useTheme } from "../lib/useTheme";

type StepStatus = "completed" | "running" | "pending";

interface StepRowProps {
  step: { name: string; description?: string; status?: StepStatus };
  index: number;
  isLast?: boolean;
}

/**
 * Numbered step in a workflow detail. Completed steps show a check;
 * running steps get a cyan ring + outward ping dot; pending steps
 * just show their step number in muted grey.
 */
export function StepRow({ step, index, isLast }: StepRowProps) {
  const { colors } = useTheme();
  const TONE: Record<StepStatus, { bg: string; border: string; color: string }> = {
    completed: {
      bg: colors.selected,
      border: colors.glassBorder,
      color: colors.success,
    },
    running: {
      bg: colors.selected,
      border: colors.glassBorder,
      color: colors.cyanLight,
    },
    pending: {
      bg: colors.selected,
      border: colors.glassBorder,
      color: colors.textMuted,
    },
  };
  const status: StepStatus = step.status ?? "pending";
  const t = TONE[status];

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 14,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: colors.glassBorder,
      }}
    >
      <View
        style={{
          width: 28,
          height: 28,
          borderRadius: 14,
          backgroundColor: t.bg,
          borderWidth: 1,
          borderColor: t.border,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {status === "completed" ? (
          <Icon name="check" size={14} color={colors.success} />
        ) : (
          <Text
            style={{
              fontSize: 12,
              fontWeight: "700",
              fontFamily: "Inter_700Bold",
              color: t.color,
            }}
          >
            {index + 1}
          </Text>
        )}
      </View>
      <View style={{ flex: 1, paddingTop: 2 }}>
        <Text
          style={{
            fontSize: 13,
            fontWeight: "600",
            color: colors.textPrimary,
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {step.name}
        </Text>
        {step.description && (
          <Text
            style={{
              fontSize: 11,
              color: colors.textMuted,
              marginTop: 2,
              fontFamily: "Inter_400Regular",
            }}
          >
            {step.description}
          </Text>
        )}
      </View>
      {status === "running" && <StatusDot status="running" ping size={7} />}
    </View>
  );
}
