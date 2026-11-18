import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ValarIcon } from "./ValarIcon";
import { DRAWER_BUTTON_INSET } from "./DrawerHost";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/**
 * Valar chat chrome (Ilık Grafit M1): a quiet centred title that clears the
 * floating menu button on the start edge and the optional trailing control
 * (the "Şu an" button) on the end edge.
 */
export function ValarHeader({ trailing }: { trailing?: React.ReactNode }) {
  const { colors } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: 44,
        marginTop: (insets.top || 0) + 8,
        paddingStart: DRAWER_BUTTON_INSET,
        paddingEnd: DRAWER_BUTTON_INSET,
      }}
    >
      <View
        accessibilityRole="header"
        style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}
      >
        <ValarIcon size={22} />
        <Text
          numberOfLines={1}
          style={{ fontFamily: "Inter_600SemiBold", fontSize: 17, color: colors.textPrimary }}
        >
          {t("valar.name")}
        </Text>
      </View>
      {trailing ? (
        <View style={{ position: "absolute", end: 10, top: 0 }}>{trailing}</View>
      ) : null}
    </View>
  );
}

/** One line of run state in the chat: colour + shape + word, never colour alone. */
export function ValarStatusLine({ state, label }: { state: "thinking" | "success" | "error" | "attention"; label: string }) {
  const { colors } = useTheme();
  const tone = state === "error" ? colors.dotError : state === "thinking" ? colors.dotWorking : state === "attention" ? colors.dotApproval : colors.dotDone;
  const glyph = state === "error" ? "■" : state === "thinking" ? "●" : state === "attention" ? "◆" : "✓";
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={label}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 18, paddingBottom: 6 }}
    >
      <Text style={{ color: tone, fontSize: 12 }}>{glyph}</Text>
      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textSecondary }}>{label}</Text>
    </View>
  );
}

/** Empty state: Valar mark, greeting and three tap-to-fill suggestion cards. */
export function ValarEmpty({ onPick }: { onPick: (text: string) => void }) {
  const { colors } = useTheme();
  const t = useT();
  const suggestions = [t("valar.suggest1"), t("valar.suggest2"), t("valar.suggest3")];
  return (
    <View style={{ gap: 16, paddingTop: 24 }}>
      <View style={{ alignItems: "center", gap: 14 }}>
        <ValarIcon size={64} tile />
        <Text
          style={{ fontFamily: "Inter_600SemiBold", fontSize: 26, color: colors.textPrimary, textAlign: "center" }}
        >
          {t("valar.greeting")}
        </Text>
      </View>
      <View style={{ gap: 8 }}>
        {suggestions.map((text) => (
          <Pressable
            key={text}
            accessibilityRole="button"
            accessibilityLabel={t("valar.suggestA11y", { text })}
            onPress={() => onPick(text)}
            style={{
              minHeight: 52,
              justifyContent: "center",
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderRadius: 16,
              backgroundColor: colors.surface,
            }}
          >
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 15, color: colors.textPrimary }}>{text}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textFaint, lineHeight: 19 }}>
        {t("chat.scopeNote")}
      </Text>
    </View>
  );
}
