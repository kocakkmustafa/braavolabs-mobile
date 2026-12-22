import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { settleDraftStart, useDraftStartStatus } from "../lib/draftStart";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** MOB-13: a start whose answer never came. Independent of the draft and of the start control, which may both be gone. */
export function DraftStartNotice({ generation }: { generation: number }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  if (useDraftStartStatus(generation) !== "unconfirmed") return null;
  return (
    <View style={{ paddingBottom: 8 }} testID="draft-start-unconfirmed">
      <Text accessibilityRole="alert" style={{ color: colors.warning }}>{t("chat.startUnconfirmed")}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          settleDraftStart(generation, "idle");
          router.push("/(tabs)/workflows");
        }}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ color: colors.primary }}>{t("workflows.recentRuns")}</Text>
      </Pressable>
    </View>
  );
}
