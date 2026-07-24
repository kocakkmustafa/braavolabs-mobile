import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api } from "../../lib/api";
import { colors, radii } from "../../lib/theme";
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

// ─── Section label (forge mono-caps, matches .sectlabel) ─────────────────────
function SectionLabel({ children }: { children: string }) {
  return (
    <Text
      style={{
        fontFamily: "SpaceMono_400Regular",
        fontSize: 10,
        color: colors.textFaint,
        textTransform: "uppercase",
        letterSpacing: 2,
        marginTop: 20,
        marginBottom: 10,
        paddingHorizontal: 2,
      }}
    >
      {children}
    </Text>
  );
}

// ─── Icon tile: steel border + arc-bright stroke icon (matches .mli .ic) ─────
function IconTile({ icon, tone }: { icon: string; tone: "arc" | "ember" | "molten" | "muted" }) {
  const toneColor: Record<typeof tone, string> = {
    arc: colors.cyanBright,    // arc-bright = #60A5FA
    ember: colors.purpleBright, // ember = #FF7A1A
    molten: colors.danger,      // molten = #FF4D4D
    muted: colors.textSecondary,
  };
  const toneBg: Record<typeof tone, string> = {
    arc: "rgba(59,130,246,0.10)",
    ember: "rgba(255,122,26,0.10)",
    molten: "rgba(255,77,77,0.10)",
    muted: "rgba(255,255,255,0.04)",
  };
  return (
    <View
      style={{
        width: 34,
        height: 34,
        borderRadius: 10,
        backgroundColor: toneBg[tone],
        borderWidth: 1,
        borderColor: colors.glassBorder, // steel #232833
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Icon name={icon} size={16} color={toneColor[tone]} />
    </View>
  );
}

// ─── Ember badge (matches .mli .badge) ───────────────────────────────────────
function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View
      style={{
        backgroundColor: colors.purpleBright, // ember
        borderRadius: 6,
        paddingHorizontal: 7,
        paddingVertical: 1,
        marginRight: 4,
      }}
    >
      <Text
        style={{
          fontFamily: "SpaceMono_400Regular",
          fontSize: 10,
          fontWeight: "600",
          color: "#1a0e03",
        }}
      >
        {count}
      </Text>
    </View>
  );
}

// ─── Single list row (matches .steel-card.flat.mli) ──────────────────────────
interface ForgeRowProps {
  icon: string;
  tone: "arc" | "ember" | "molten" | "muted";
  title: string;
  subtitle?: string;
  badge?: number;
  isLast?: boolean;
  onPress?: () => void;
}

function ForgeRow({ icon, tone, title, subtitle, badge, isLast, onPress }: ForgeRowProps) {
  return (
    <Pressable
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
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: "rgba(255,255,255,0.04)",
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
              fontFamily: "SpaceMono_400Regular",
              fontSize: 10.5,
              color: colors.textFaint,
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

        // Sum awaiting-review drafts across the first company (same as drafts screen)
        if (companies.length > 0) {
          try {
            const drafts = await api.listDrafts(token!, companies[0].id);
            if (!cancelled) {
              setDraftCount(drafts.filter((d) => d.status === "DRAFT").length);
            }
          } catch {
            // non-fatal
          }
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
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />

      {/* FORGE header: title left, avatar right */}
      <Header
        title={t("nav.more")}
        subtitle={user?.email ?? undefined}
        trailing={
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: radii.pill,
              backgroundColor: colors.cobaltDeep,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontFamily: "Inter_600SemiBold",
                fontSize: 12,
                fontWeight: "600",
                color: "#fff",
              }}
            >
              {av}
            </Text>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 110 }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── MONITOR group ──────────────────────────────────────── */}
        <SectionLabel>{t("more.sectionMonitor")}</SectionLabel>
        <View
          style={{
            borderRadius: radii.lg,
            borderWidth: 1,
            borderColor: colors.glassBorder,
            backgroundColor: colors.glassBg,
            overflow: "hidden",
          }}
        >
          {/* Arc top-edge rim light */}
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              left: 18,
              right: 18,
              height: 1,
              backgroundColor: "rgba(59,130,246,0.45)",
            }}
          />
          <ForgeRow
            icon="article"
            tone="arc"
            title={t("nav.drafts")}
            subtitle={t("more.draftsSubtitle")}
            badge={draftCount}
            onPress={() => router.push("/drafts")}
          />
          <ForgeRow
            icon="shield"
            tone="molten"
            title={t("more.risk")}
            subtitle={t("more.riskSubtitle")}
            badge={riskCount}
            onPress={() => router.push("/risks")}
          />
          <ForgeRow
            icon="insights"
            tone="arc"
            title={t("more.analytics")}
            subtitle={t("more.analyticsSubtitle")}
            onPress={() => router.push("/analytics")}
          />
          <ForgeRow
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
            borderWidth: 1,
            borderColor: colors.glassBorder,
            backgroundColor: colors.glassBg,
            overflow: "hidden",
          }}
        >
          {/* Arc top-edge rim light */}
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              left: 18,
              right: 18,
              height: 1,
              backgroundColor: "rgba(59,130,246,0.45)",
            }}
          />
          <ForgeRow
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
