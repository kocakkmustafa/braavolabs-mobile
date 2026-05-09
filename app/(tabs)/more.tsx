import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useAppStore } from "../../lib/store";
import { colors } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { MoreRow } from "../../components/MoreRow";

export default function MoreScreen() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <Header
        title="More"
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
            title="Drafts"
            subtitle="AI-generated content awaiting publish"
            onPress={() => router.push("/drafts")}
          />
          <MoreRow
            icon="shield"
            tone="red"
            title="Risk Shield"
            subtitle="Cost anomalies, brand violations, loops"
            onPress={() => router.push("/risks")}
          />
          <MoreRow
            icon="insights"
            tone="purple"
            title="Analytics"
            subtitle="Spend trend, agents, tool usage"
            isLast
            onPress={() => router.push("/analytics")}
          />
        </GlassCard>

        <SectionLabel>Account</SectionLabel>
        <GlassCard padding={0}>
          <MoreRow
            icon="settings"
            tone="muted"
            title="Settings"
            subtitle="Workspace, plan, billing"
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
