import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { StatusDot } from "./StatusDot";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { jobState, JOB_STATE_DOT, JOB_STATE_LABEL_KEY } from "../lib/pipelines";
import type { Pipeline } from "../lib/api";

interface PipelineRowProps {
  pipeline: Pipeline;
  isLast?: boolean;
}

// Was a map keyed on `pipeline.status`, which no endpoint sends: the
// `?? "DRAFT"` fallback meant every live, scheduled job announced itself as
// a draft — to the eye and to screen readers. State now comes from fields
// that exist (lib/pipelines.ts).

export function PipelineRow({ pipeline, isLast }: PipelineRowProps) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const state = jobState(pipeline);
  const dotStatus = JOB_STATE_DOT[state];
  const statusLabel = t(JOB_STATE_LABEL_KEY[state]);

  return (
    <Pressable
      cssInterop={false}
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
        borderBottomColor: colors.glassBorder,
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
            backgroundColor: colors.selected,
            borderWidth: 1,
            borderColor: colors.glassBorder,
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
            {/* No ping — a pipeline record cannot prove anything is executing. */}
          <StatusDot status={dotStatus} size={7} />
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
