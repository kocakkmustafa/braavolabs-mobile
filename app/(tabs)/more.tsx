import { useTheme } from "../../lib/useTheme";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api } from "../../lib/api";
import { radii } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { Icon } from "../../components/Icon";
import { useT } from "../../lib/i18n";

// ─── Avatar initials helper ───────────────────────────────────────────────────
function initials(name: string | null, email: string): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  return email.slice(0, 2).toUpperCase();
}

// ─── Section label (mono caps, matches .sectlabel) ─────────────────────
function SectionLabel({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text
      style={{
        fontFamily: "Inter_400Regular",
        fontSize: 10,
        color: colors.textFaint,
        textTransform: "uppercase",
        letterSpacing: 0,
        marginTop: 20,
        marginBottom: 10,
        paddingHorizontal: 2,
      }}
    >
      {children}
    </Text>
  );
}

// ─── Icon tile: borderless tinted tile + stroke icon ─────
function IconTile({ icon, tone }: { icon: string; tone: "arc" | "ember" | "molten" | "muted" }) {
  const { colors } = useTheme();
  const toneColor: Record<typeof tone, string> = {
    arc: colors.text2,
    ember: colors.dotApproval,
    molten: colors.dotError,
    muted: colors.textSecondary,
  };
  const toneBg: Record<typeof tone, string> = {
    arc: colors.selected,
    ember: colors.surface,
    molten: colors.surface,
    muted: colors.surfaceVariant,
  };
  return (
    <View
      style={{
        width: 34,
        height: 34,
        borderRadius: 10,
        backgroundColor: toneBg[tone],
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Icon name={icon} size={16} color={toneColor[tone]} />
    </View>
  );
}

// ─── Count badge (approval tone) ───────────────────────────────────────
function Badge({ count }: { count: number }) {
  const { colors } = useTheme();
  if (count <= 0) return null;
  return (
    <View
      style={{
        backgroundColor: colors.selected,
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 1,
        marginRight: 4,
      }}
    >
      <Text
        style={{
          fontFamily: "Inter_400Regular",
          fontSize: 12,
          fontWeight: "600",
          color: colors.approval,
        }}
      >
        {`◆ ${count}`}
      </Text>
    </View>
  );
}

// ─── Single list row (matches .steel-card.flat.mli) ──────────────────────────
interface WorkflowRowProps {
  icon: string;
  tone: "arc" | "ember" | "molten" | "muted";
  title: string;
  subtitle?: string;
  badge?: number;
  isLast?: boolean;
  onPress?: () => void;
}

function WorkflowRow({ icon, tone, title, subtitle, badge, isLast, onPress }: WorkflowRowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      cssInterop={false}
      onPress={() => {
        Haptics.selectionAsync();
        onPress?.();
      }}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 13,
        paddingHorizontal: 15,
        paddingVertical: 14,
        minHeight: 44,
      })}
    >
      <IconTile icon={icon} tone={tone} />
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 14.5,
            fontWeight: "500",
            fontFamily: "Inter_600SemiBold",
            color: colors.textPrimary,
          }}
        >
          {title}
        </Text>
        {subtitle && (
          <Text
            style={{
              fontFamily: "Inter_400Regular",
              fontSize: 12.5,
              color: colors.text3,
              marginTop: 2,
            }}
          >
            {subtitle}
          </Text>
        )}
      </View>
      {badge !== undefined && badge > 0 && <Badge count={badge} />}
      <Icon name="chevron_right" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────
export default function MoreScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const token = useAppStore((s) => s.token);

  const [draftCount, setDraftCount] = useState(0);
  const [riskCount, setRiskCount] = useState(0);

  // Lightweight badge-refresh on tab focus: fetch drafts + risk events counts.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    async function fetchCounts() {
      try {
        const [companies, risks] = await Promise.all([
          api.listCompanies(token!),
          api.riskEvents(token!, 50),
        ]);
        if (cancelled) return;

        // The badge represents actionable drafts in every active workspace.
        const activeCompanies = companies.filter((company) => company.status === "ACTIVE");
        if (activeCompanies.length > 0) {
          try {
            const draftLists = await Promise.all(activeCompanies.map((company) => api.listDrafts(token!, company.id)));
            if (!cancelled) {
              setDraftCount(draftLists.reduce((sum, drafts) => sum + drafts.filter((draft) => draft.status === "PENDING").length, 0));
            }
          } catch {
            if (!cancelled) setDraftCount(0);
          }
        } else {
          setDraftCount(0);
        }

        if (!cancelled) {
          setRiskCount(
            risks.filter(
              (e) => e.severity === "HIGH" || e.severity === "CRITICAL",
            ).length,
          );
        }
      } catch {
        // non-fatal — badges stay at 0 on network error
      }
    }

    fetchCounts();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Avatar initials
  const av = user ? initials(user.name, user.email) : "··";

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />

      {/* header: title left, avatar right */}
      <Header
        title={t("nav.more")}
        subtitle={user?.email ?? undefined}
        trailing={
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: radii.pill,
              backgroundColor: colors.selected,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontFamily: "Inter_600SemiBold",
                fontSize: 12,
                fontWeight: "600",
                color: colors.textPrimary,
              }}
            >
              {av}
            </Text>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 32 }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── MONITOR group ──────────────────────────────────────── */}
        <SectionLabel>{t("more.sectionMonitor")}</SectionLabel>
        <View
          style={{
            borderRadius: radii.lg,
            backgroundColor: colors.glassBg,
            overflow: "hidden",
          }}
        >
          <WorkflowRow
            icon="article"
            tone="arc"
            title={t("nav.drafts")}
            subtitle={t("more.draftsSubtitle")}
            badge={draftCount}
            onPress={() => router.push("/drafts")}
          />
          <WorkflowRow
            icon="shield"
            tone="molten"
            title={t("more.risk")}
            subtitle={t("more.riskSubtitle")}
            badge={riskCount}
            onPress={() => router.push("/risks")}
          />
          <WorkflowRow
            icon="insights"
            tone="arc"
            title={t("more.analytics")}
            subtitle={t("more.analyticsSubtitle")}
            onPress={() => router.push("/analytics")}
          />
          <WorkflowRow
            icon="devices"
            tone="arc"
            title={t("more.companion")}
            subtitle={t("more.companionSubtitle")}
            isLast
            onPress={() => router.push("/companion")}
          />
        </View>

        {/* ── ACCOUNT group ──────────────────────────────────────── */}
        <SectionLabel>{t("more.sectionAccount")}</SectionLabel>
        <View
          style={{
            borderRadius: radii.lg,
            backgroundColor: colors.glassBg,
            overflow: "hidden",
          }}
        >
          <WorkflowRow
            icon="settings"
            tone="muted"
            title={t("nav.settings")}
            subtitle={t("more.settingsSubtitle")}
            isLast
            onPress={() => router.push("/settings")}
          />
        </View>
      </ScrollView>
    </View>
  );
}
