import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useAppStore } from "../../lib/store";
import { colors } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { MoreRow } from "../../components/MoreRow";
import { useT } from "../../lib/i18n";

export default function MoreScreen() {
  const t = useT();
  const router = useRouter();
  const user = useAppStore((s) => s.user);

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <Header
        title={t("nav.more")}
        subtitle={user?.email ?? "Tools and account"}
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
      >
        <SectionLabel>Monitor</SectionLabel>
        <GlassCard padding={0} style={{ marginBottom: 20 }}>
          <MoreRow
            icon="article"
            tone="cyan"
            title={t("nav.drafts")}
            subtitle={t("more.draftsSubtitle")}
            onPress={() => router.push("/drafts")}
          />
          <MoreRow
            icon="shield"
            tone="red"
            title={t("more.risk")}
            subtitle={t("more.riskSubtitle")}
            onPress={() => router.push("/risks")}
          />
          <MoreRow
            icon="insights"
            tone="purple"
            title={t("more.analytics")}
            subtitle={t("more.analyticsSubtitle")}
            isLast
            onPress={() => router.push("/analytics")}
          />
        </GlassCard>

        <SectionLabel>Account</SectionLabel>
        <GlassCard padding={0}>
          <MoreRow
            icon="settings"
            tone="muted"
            title={t("nav.settings")}
            subtitle={t("more.settingsSubtitle")}
            isLast
            onPress={() => router.push("/settings")}
          />
        </GlassCard>
      </ScrollView>
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text
      style={{
        fontSize: 11,
        color: colors.textMuted,
        textTransform: "uppercase",
        letterSpacing: 1.2,
        fontWeight: "600",
        fontFamily: "Inter_600SemiBold",
        paddingHorizontal: 4,
        paddingBottom: 8,
        paddingTop: 4,
      }}
    >
      {children}
    </Text>
  );
}
