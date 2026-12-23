import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { clearDraftStartWarning, useDraftStartState } from "../lib/draftStart";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** MOB-13: a start whose answer never came. Independent of the draft and of the start control, which may both be gone. */
export function DraftStartNotice({ generation }: { generation: number }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  if (!useDraftStartState(generation).unconfirmed) return null;
  const content = (
    <>
      <Text accessibilityRole="alert" style={{ color: colors.warning }}>{t("chat.startUnconfirmed")}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          clearDraftStartWarning(generation);
          router.push("/(tabs)/workflows");
        }}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ color: colors.primary }}>{t("workflows.recentRuns")}</Text>
      </Pressable>
    </>
  );
  if (Platform.OS !== "android") return <View style={{ paddingBottom: 8 }} testID="draft-start-unconfirmed">{content}</View>;
  // Beside an open keyboard it gives way to the text box, as the start control does (app/chat/index.tsx).
  return (
    <ScrollView testID="draft-start-unconfirmed" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 8 }} style={{ flexGrow: 0, flexShrink: 1 }}>
      {content}
    </ScrollView>
  );
}
