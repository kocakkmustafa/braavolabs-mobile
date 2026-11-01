import { useTheme } from "../../lib/useTheme";
/**
 * Settings → Language.
 *
 * Lets the user override the OS-derived locale at runtime. Stored in
 * AsyncStorage so it survives app restarts. Arabic flips RTL mode at
 * the platform level on switch, with a "restart the app to apply"
 * banner since Expo Router doesn't re-layout live.
 *
 * THE FORGE re-skin: steel rows, arc-active selected locale, check icon.
 */

import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { radii } from "../../lib/theme";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { MeshBackground } from "../../components/MeshBackground";
import { setLocale, useLocale, useT, type Locale } from "../../lib/i18n";

const OPTIONS: Array<{ code: Locale; name: string; native: string; rtl?: boolean }> = [
  { code: "en", name: "English", native: "English" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "es-419", name: "Spanish (Latin America)", native: "Español (Latinoamérica)" },
  { code: "pt-BR", name: "Portuguese (Brazil)", native: "Português (Brasil)" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "fr", name: "French", native: "Français" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "ar", name: "Arabic", native: "العربية", rtl: true },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "pl", name: "Polish", native: "Polski" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "zh-Hans", name: "Chinese (Simplified)", native: "简体中文" },
];

export default function LanguageScreen() {
  const { colors } = useTheme();
  const t = useT();
  const current = useLocale();

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={t("settings.language")} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
        {/* ── Section label ───────────────────────────────────────────── */}
        <Text
          style={{
            textAlign: Platform.OS === "web" ? undefined : "left",
            fontSize: 11,
            fontWeight: "600",
            fontFamily: "Inter_600SemiBold",
            color: colors.textFaint,
            letterSpacing: 0,
            paddingHorizontal: 4,
            marginBottom: 8,
          }}
        >
          {t("settings.language")}
        </Text>

        {/* ── Locale list — steel rows ─────────────────────────────── */}
        <GlassCard padding={0} style={{ marginBottom: 16 }}>
          {OPTIONS.map((opt, i) => {
            const isSelected = current === opt.code;
            return (
              <Pressable
                cssInterop={false}
                key={opt.code}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={opt.native}
                onPress={() => {
                  Haptics.selectionAsync();
                  setLocale(opt.code);
                }}
                style={({ pressed }) => ({
                  paddingHorizontal: 14,
                  paddingVertical: 14,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  opacity: pressed ? 0.7 : 1,
                  // arc tint on selected row
                  backgroundColor: isSelected
                    ? colors.selected
                    : "transparent",
                  borderBottomWidth: i === OPTIONS.length - 1 ? 0 : 1,
                  borderBottomColor: colors.glassBorder,
                  minHeight: 52,
                })}
              >
                {/* Language globe icon tinted per selection */}
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: radii.sm,
                    backgroundColor: isSelected
                      ? colors.selected
                      : colors.surfaceVariant,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name="language"
                    size={18}
                    color={isSelected ? colors.cobaltGlow : colors.textFaint}
                  />
                </View>

                {/* Native + English label */}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "600",
                      fontFamily: "Inter_600SemiBold",
                      color: isSelected ? colors.cyanBright : colors.textPrimary,
                    }}
                  >
                    {opt.native}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11,
                      color: colors.textFaint,
                      fontFamily: "Inter_400Regular",
                      marginTop: 2,
                    }}
                  >
                    {opt.name}
                    {opt.rtl ? " · RTL" : ""}
                  </Text>
                </View>

                {/* RTL badge */}
                {opt.rtl && !isSelected && (
                  <Icon
                    name="format_textdirection_r_to_l"
                    size={16}
                    color={colors.textFaint}
                  />
                )}

                {/* Arc check icon for active locale */}
                {isSelected && (
                  <Icon
                    name="check_circle"
                    size={20}
                    color={colors.cobaltGlow}
                  />
                )}
              </Pressable>
            );
          })}
        </GlassCard>

        {/* ── Footer note ─────────────────────────────────────────────── */}
        <Text
          style={{
            textAlign: Platform.OS === "web" ? undefined : "left",
            fontSize: 11,
            color: colors.textFaint,
            paddingHorizontal: 4,
            lineHeight: 16,
            fontFamily: "Inter_400Regular",
          }}
        >
          {current === "ar"
            ? t("language.rtlNote")
            : t("language.note")}
        </Text>
      </ScrollView>
    </View>
  );
}
