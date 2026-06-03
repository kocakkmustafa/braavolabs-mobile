import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { api, type Company, type UserMe } from "../../lib/api";
import { colors, radii } from "../../lib/theme";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { useT } from "../../lib/i18n";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { Input } from "../../components/Input";
import { FilterPills } from "../../components/FilterPills";
import { StatusDot } from "../../components/StatusDot";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { Icon } from "../../components/Icon";

const STATUS_FILTERS = ["ALL", "ACTIVE", "PAUSED", "DRAFT", "ARCHIVED"] as const;
type Filter = (typeof STATUS_FILTERS)[number];

const PAID_PLANS = new Set(["CREATOR", "PRO", "BUSINESS", "ENTERPRISE"]);
const WEB_DASHBOARD_URL = "https://braavolabs.com/dashboard";

// Map company status → StatusDot status name + whether to show ping ring
type DotStatus = "running" | "completed" | "paused" | "draft" | "archived";
const STATUS_DOT: Record<Company["status"], DotStatus> = {
  ACTIVE: "completed",   // arc-blue — idle/active
  PAUSED: "paused",      // steel-hi
  DRAFT: "draft",        // text-muted
  ARCHIVED: "archived",  // text-faint
};

// Subtitle label for status
const STATUS_LABEL: Record<Company["status"], string> = {
  ACTIVE: "idle",
  PAUSED: "paused",
  DRAFT: "draft",
  ARCHIVED: "archived",
};

/** Single workspace list row — `.steel-card.flat.mli` pattern from THE FORGE mock. */
function WorkspaceRow({ company, isLast }: { company: Company; isLast: boolean }) {
  const router = useRouter();
  const dotStatus = STATUS_DOT[company.status] ?? "draft";
  const isRunning = false; // agentCount running state not exposed on list; dot pings only when truly RUNNING
  const agentCount = company.agentCount ?? 0;
  const statusLabel = STATUS_LABEL[company.status] ?? company.status.toLowerCase();
  const subtitle = agentCount > 0
    ? `${agentCount} agent${agentCount !== 1 ? "s" : ""} · ${statusLabel}`
    : statusLabel;

  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        router.push(`/companies/${company.id}`);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${company.name}, ${subtitle}`}
      accessibilityHint="Opens the workspace detail screen"
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        // steel-card flat: metal bg + steel border + arc rim light
        backgroundColor: "rgba(27,31,41,0.92)",
        borderWidth: 1,
        borderColor: colors.steelShadow,
        borderRadius: radii.lg,
        marginBottom: isLast ? 0 : 10,
        overflow: "hidden",
      })}
    >
      {/* Arc-blue rim light on top edge — steel-card::before equivalent */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 18,
          right: 18,
          height: 1,
          backgroundColor: "rgba(59,130,246,0.35)",
        }}
      />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 13,
          paddingVertical: 14,
          paddingHorizontal: 15,
        }}
      >
        {/* Leading status dot */}
        <StatusDot status={dotStatus} ping={isRunning} size={9} />

        {/* Text block */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              fontSize: 14.5,
              fontWeight: "500",
              color: colors.textPrimary,
              fontFamily: "Inter_500Medium",
            }}
          >
            {company.name}
          </Text>
          <Text
            numberOfLines={1}
            style={{
              fontSize: 10.5,
              color: colors.textFaint,
              fontFamily: "SpaceMono_400Regular",
              marginTop: 2,
            }}
          >
            {subtitle}
          </Text>
        </View>

        {/* Chevron */}
        <Icon name="chevron_right" size={18} color={colors.textFaint} />
      </View>
    </Pressable>
  );
}

export default function CompaniesScreen() {
  const token = useAppStore((s) => s.token);
  const router = useRouter();
  const t = useT();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [me, setMe] = useState<UserMe | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [data, profile] = await Promise.all([
        api.listCompanies(token),
        api.me(token).catch(() => null),
      ]);
      setCompanies(data);
      if (profile) setMe(profile);
    } catch {
      // surface silently
    } finally {
      setLoaded(true);
    }
  }, [token]);

  useFocusPoll(load, { intervalMs: 30000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const visible = companies.filter((c) => {
    if (filter !== "ALL" && c.status !== filter) return false;
    if (search && !c.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />

      {/* Page header — "Workspaces" + count subtitle (mhead pattern) */}
      <Header
        title={t("nav.companiesTitle")}
        subtitle={`${companies.length} workspace${companies.length !== 1 ? "s" : ""}`}
      />

      {/* Search bar */}
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Input
          icon="search"
          placeholder={t("companies.searchPlaceholder")}
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {/* Status filter pills */}
      <FilterPills options={STATUS_FILTERS} value={filter} onChange={setFilter} />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {/* Section header label — ".sectlabel" pattern from mock */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginTop: 4,
            marginBottom: 10,
          }}
        >
          <Text
            style={{
              fontSize: 10,
              letterSpacing: 1.4,
              textTransform: "uppercase",
              color: colors.textFaint,
              fontFamily: "SpaceMono_400Regular",
            }}
          >
            Workspaces
          </Text>
          {loaded && (
            <Text
              style={{
                marginLeft: 8,
                fontSize: 10,
                color: colors.cyanBright,
                fontFamily: "SpaceMono_400Regular",
              }}
            >
              {visible.length}
            </Text>
          )}
        </View>

        {/* List body */}
        {!loaded ? (
          <View style={{ gap: 10 }}>
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} height={56} radius={radii.lg} />
            ))}
          </View>
        ) : visible.length === 0 ? (
          companies.length === 0 ? (
            (() => {
              // Mobile is read+approve, authoring lives on the web.
              // Funnel: subscribed → "open web dashboard"; not yet →
              // "choose a plan" (in-app IAP) then web. Plan check
              // covers both the Stripe-side plan field on the
              // tenant and the IAP-side entitlement on the user.
              const planActive = !!me && PAID_PLANS.has(me.tenant.plan);
              return (
                <EmptyState
                  icon="workspaces"
                  title={t("empty.workspaceTitle")}
                  description={t("empty.workspaceDesc")}
                  actionLabel={planActive ? t("empty.openWeb") : t("empty.subscribe")}
                  onAction={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    if (planActive) {
                      openExternalUrl(WEB_DASHBOARD_URL);
                    } else {
                      router.push("/settings/plans");
                    }
                  }}
                  secondaryActionLabel={planActive ? undefined : t("empty.alreadySubscribed")}
                  onSecondaryAction={
                    planActive
                      ? undefined
                      : () => {
                          Haptics.selectionAsync();
                          openExternalUrl(WEB_DASHBOARD_URL);
                        }
                  }
                />
              );
            })()
          ) : (
            <EmptyState
              icon="search_off"
              title={t("companies.noMatches")}
              description="Try a different filter or search term."
            />
          )
        ) : (
          <View>
            {visible.map((c, i) => (
              <WorkspaceRow
                key={c.id}
                company={c}
                isLast={i === visible.length - 1}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
