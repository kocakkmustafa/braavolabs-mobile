import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { StatusDot } from "./StatusDot";
import { colors } from "../lib/theme";
import { useT } from "../lib/i18n";
import type { Pipeline } from "../lib/api";

interface PipelineRowProps {
  pipeline: Pipeline;
  isLast?: boolean;
}

const STATUS_DOT: Record<string, Parameters<typeof StatusDot>[0]["status"]> = {
  ACTIVE: "running",
  RUNNING: "running",
  PAUSED: "paused",
  COMPLETED: "completed",
  FAILED: "failed",
  DRAFT: "draft",
};

export function PipelineRow({ pipeline, isLast }: PipelineRowProps) {
  const t = useT();
  const router = useRouter();
  const upper = (pipeline.status ?? "DRAFT").toUpperCase();
  const dotStatus = STATUS_DOT[upper] ?? "draft";
  const ping = upper === "ACTIVE" || upper === "RUNNING";
  const statusLabel = t(`status.${upper.toLowerCase()}`);

  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        router.push(`/workflows/${pipeline.id}`);
      }}
      accessibilityRole="button"
      accessibilityLabel={t("status.a11yLabel", {
        name: pipeline.name,
        status: statusLabel,
      })}
      accessibilityHint={t("status.a11yHintWorkflow")}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: "rgba(255,255,255,0.04)",
        minHeight: 44,
      })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingVertical: 12,
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            backgroundColor: "rgba(59,130,246,0.10)",
            borderWidth: 1,
            borderColor: "rgba(59,130,246,0.20)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="account_tree" size={18} color={colors.cyanLight} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              marginBottom: 2,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: colors.textPrimary,
                fontFamily: "Inter_600SemiBold",
                flexShrink: 1,
              }}
            >
              {pipeline.name}
            </Text>
            <StatusDot status={dotStatus} ping={ping} size={7} />
          </View>
          <Text
            style={{
              fontSize: 11,
              color: colors.textMuted,
              fontFamily: "Inter_400Regular",
            }}
          >
            {t("status.stepCount", { n: pipeline.steps?.length ?? 0 })}
          </Text>
        </View>
        <Icon name="chevron_right" size={18} color={colors.textFaint} />
      </View>
    </Pressable>
  );
}
