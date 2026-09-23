import { ScrollView, Text, View } from "react-native";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { MeshBackground } from "../../components/MeshBackground";
import fontNotices from "../../lib/fontNotices.json";
import { useT } from "../../lib/i18n";
import { useTheme } from "../../lib/useTheme";

/** Full OFL notices for the font copies embedded in the mobile binary. */
export default function FontLicensesScreen() {
  const { colors } = useTheme();
  const t = useT();

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={t("settings.fontLicenses")} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {Object.entries(fontNotices).map(([family, notice]) => (
          <GlassCard key={family} padding={16} style={{ marginBottom: 14 }}>
            <Text style={{ color: colors.textPrimary, fontSize: 16, fontFamily: "Inter_700Bold", marginBottom: 10 }}>
              {family}
            </Text>
            <Text selectable style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>
              {notice}
            </Text>
          </GlassCard>
        ))}
      </ScrollView>
    </View>
  );
}
