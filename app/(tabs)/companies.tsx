import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { api, type Company, type UserMe } from "../../lib/api";
import { colors } from "../../lib/theme";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { useT } from "../../lib/i18n";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { Input } from "../../components/Input";
import { FilterPills } from "../../components/FilterPills";
import { GlassCard } from "../../components/GlassCard";
import { CompanyRow } from "../../components/CompanyRow";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";

const STATUS_FILTERS = ["ALL", "ACTIVE", "PAUSED", "DRAFT", "ARCHIVED"] as const;
type Filter = (typeof STATUS_FILTERS)[number];

const PAID_PLANS = new Set(["CREATOR", "PRO", "BUSINESS", "ENTERPRISE"]);
const WEB_DASHBOARD_URL = "https://braavolabs.com/dashboard";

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
      <Header
        title={t("nav.companiesTitle")}
        subtitle={`${companies.length} workspaces`}
      />
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Input
          icon="search"
          placeholder={t("companies.searchPlaceholder")}
          value={search}
          onChangeText={setSearch}
        />
      </View>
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
        <GlassCard padding={16}>
          {!loaded ? (
            <View style={{ gap: 8 }}>
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} height={56} radius={12} />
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
                <CompanyRow
                  key={c.id}
                  company={c}
                  isLast={i === visible.length - 1}
                />
              ))}
            </View>
          )}
        </GlassCard>
      </ScrollView>
    </View>
  );
}
