import { Redirect } from "expo-router";
import { ActivityIndicator, Text, View } from "react-native";
import { useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { HelmetLogo } from "../components/HelmetLogo";

/** Quiet loading surface while the existing auth state hydrates. */
export default function Index() {
  const { colors } = useTheme();
  const t = useT();
  const hydrated = useAppStore((s) => s.hydrated);
  const token = useAppStore((s) => s.token);

  if (hydrated) {
    return <Redirect href={token ? "/(tabs)" : "/(auth)/login"} />;
  }

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        alignItems: "center",
        justifyContent: "center",
        padding: 28,
        gap: 24,
      }}
    >
      <HelmetLogo size={88} glow={false} />
      <View style={{ alignItems: "center", gap: 8 }}>
        <Text
          style={{
            fontSize: 30,
            color: colors.textPrimary,
            fontFamily: "SpaceGrotesk_700Bold",
          }}
        >
          BRAAVO
        </Text>
        <Text
          style={{
            fontSize: 12,
            color: colors.textMuted,
            fontFamily: "Inter_400Regular",
            textAlign: "center",
          }}
        >
          {t("splash.tagline")}
        </Text>
      </View>
      <ActivityIndicator color={colors.textMuted} accessibilityState={{ busy: true }} />
    </View>
  );
}
