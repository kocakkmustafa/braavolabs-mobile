import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Company } from "../../lib/api";
import { colors } from "../../lib/theme";
import { useFocusPoll } from "../../lib/useFocusPoll";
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

export default function CompaniesScreen() {
  const token = useAppStore((s) => s.token);

  const [companies, setCompanies] = useState<Company[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api.listCompanies(token);
      setCompanies(data);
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
        title="AI Companies"
        subtitle={`${companies.length} workspaces`}
      />
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Input
          icon="search"
          placeholder="Search companies, agents, runs…"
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
            <EmptyState
              icon="workspaces"
              title={companies.length === 0 ? "No companies yet" : "No matches"}
              description={
                companies.length === 0
                  ? "Create one from the web dashboard."
                  : "Try a different filter or search term."
              }
            />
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
