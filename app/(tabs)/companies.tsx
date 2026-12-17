import { useTheme } from "../../lib/useTheme";
import { useCallback, useRef, useState } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { workspaceEmptyState } from "../../lib/workspaceEmptyState";
import { api, isCanonicalPaidPlan, type Company, type Pipeline, type UserMe } from "../../lib/api";
import { radii } from "../../lib/theme";
import { timeAgo, timeUntil } from "../../lib/timeAgo";
import { describeJob } from "../../lib/pipelines";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { useT } from "../../lib/i18n";
import { Header } from "../../components/Header";
import { Input } from "../../components/Input";
import { FilterPills } from "../../components/FilterPills";
import { StatusDot } from "../../components/StatusDot";
import { EmptyState } from "../../components/EmptyState";
import { GlassCard } from "../../components/GlassCard";
import { Skeleton } from "../../components/Skeleton";
import { Icon } from "../../components/Icon";

const STATUS_FILTERS = ["ALL", "ACTIVE", "PAUSED", "DRAFT", "ARCHIVED"] as const;
type Filter = (typeof STATUS_FILTERS)[number];

// Filter chip label keys — kept consistent with the row status labels
// (STATUS_LABEL_KEY) so the chip and the row read the same word.
const FILTER_LABEL_KEY: Record<Filter, string> = {
  ALL: "companies.filterAll",
  ACTIVE: "companies.statusIdle",
  PAUSED: "companies.statusPaused",
  DRAFT: "companies.statusDraft",
  ARCHIVED: "companies.statusArchived",
};

const WEB_DASHBOARD_URL = "https://app.braavolabs.com/dashboard";

// Map company status → StatusDot status name + whether to show ping ring
type DotStatus = "running" | "completed" | "paused" | "draft" | "archived";
const STATUS_DOT: Record<Company["status"], DotStatus> = {
  ACTIVE: "completed",   // arc-blue — idle/active
  PAUSED: "paused",      // steel-hi
  DRAFT: "draft",        // text-muted
  ARCHIVED: "archived",  // text-faint
};

// Subtitle label key for status → companies.statusIdle/Paused/Draft/Archived
const STATUS_LABEL_KEY: Record<Company["status"], string> = {
  ACTIVE: "companies.statusIdle",
  PAUSED: "companies.statusPaused",
  DRAFT: "companies.statusDraft",
  ARCHIVED: "companies.statusArchived",
};

/** Single workspace list row — `.steel-card.flat.mli` pattern from mock. */
function WorkspaceRow({ company, isLast }: { company: Company; isLast: boolean }) {
  const { colors } = useTheme();
  const router = useRouter();
  const t = useT();
  const dotStatus = STATUS_DOT[company.status] ?? "draft";
  const isRunning = false; // agentCount running state not exposed on list; dot pings only when truly RUNNING
  const agentCount = company.agentCount ?? 0;
  const statusLabelKey = STATUS_LABEL_KEY[company.status];
  const statusLabel = statusLabelKey ? t(statusLabelKey) : company.status.toLowerCase();
  const subtitle = agentCount > 0
    ? `${t("companies.agentCount", { n: agentCount })} · ${statusLabel}`
    : statusLabel;

  return (
    <Pressable
      cssInterop={false}
      onPress={() => {
        Haptics.selectionAsync();
        router.push(`/companies/${company.id}`);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${company.name}, ${subtitle}`}
      accessibilityHint={t("companies.rowHint")}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        // v2 text-first (comp 02): hairline row, no card frame, no chevron —
        // the row itself is the affordance (a11y hint says it opens).
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 11,
        paddingVertical: 14,
      })}
    >
      <View style={{ marginTop: 6 }}>
        <StatusDot status={dotStatus} ping={isRunning} size={7} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{ fontSize: 14.5, color: colors.textPrimary, fontFamily: "Inter_400Regular" }}
        >
          {company.name}
        </Text>
        <Text
          numberOfLines={1}
          style={{ fontSize: 13, color: colors.textMuted, fontFamily: "Inter_400Regular", marginTop: 2 }}
        >
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

export default function CompaniesScreen() {
  const { colors } = useTheme();
  const token = useAppStore((s) => s.token);
  const { openWithRetry, isCurrentVisit, updateLinkContext } = useDisclosureLink(useNavigation());
  const router = useRouter();
  const t = useT();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [me, setMe] = useState<UserMe | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!token) return;
    const seq = ++loadSeq.current;
    try {
      const [data, profile, pipes, scheduled] = await Promise.all([
        api.listCompanies(token),
        api.me(token).catch(() => null),
        api.listPipelines(token).catch(() => null),
        // Scheduled jobs carry the live scheduler's real nextRunAt; merged
        // below so the jobs list can say "in 4h" instead of only "6d ago".
        api.listScheduledPipelines(token).catch(() => null),
      ]);
      if (seq !== loadSeq.current) return;
      if (!Array.isArray(data)) throw new Error("Invalid workspace list");
      updateLinkContext(!data.length && profile?.tenant?.plan?.trim() ? profile.tenant.plan : null);
      setCompanies(data);
      setMe(profile);
      const workspaceIds = new Set(data.map(c => c.id));
      const jobs = Array.isArray(pipes) ? pipes.filter(p => workspaceIds.has(p.companyId)) : null;
      const schedule = Array.isArray(scheduled) ? scheduled : null;
      if (jobs) {
        const nextById = new Map(schedule?.map(p => [p.id, p]));
        setPipelines(jobs.map(p => {
          const entry = nextById.get(p.id);
          return { ...p, nextRunAt: entry?.companyId === p.companyId ? entry.nextRunAt : null };
        }));
      } else {
        // Keep only still-relevant cached jobs. A previous next run is no longer confirmed.
        setPipelines(previous => previous.filter(p => workspaceIds.has(p.companyId))
          .map(p => ({ ...p, nextRunAt: null })));
      }
      const missingSchedule = !schedule && jobs?.some(p => p.enabled !== false && p.trigger?.toUpperCase() === "SCHEDULED");
      setLoadError(data.length ? !jobs || !!missingSchedule : !profile?.tenant?.plan?.trim());
    } catch {
      // Keep whatever is already on screen and flag the failure so we
      // render an honest error state instead of the welcome funnel.
      if (seq === loadSeq.current) {
        updateLinkContext(null);
        setPipelines(previous => previous.map(p => ({ ...p, nextRunAt: null })));
        setLoadError(true);
      }
    } finally {
      if (seq === loadSeq.current) setLoaded(true);
    }
  }, [token, updateLinkContext]);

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

  const visibleIds = new Set(visible.map(c => c.id));
  const visibleJobs = pipelines.filter(p => visibleIds.has(p.companyId));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {/* Page header — "Workspaces" + count subtitle (mhead pattern) */}
      <Header
        title={t("nav.companiesTitle")}
        subtitle={loaded && (!loadError || companies.length > 0) ? t("companies.count", { n: companies.length }) : undefined}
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
      <FilterPills
        options={STATUS_FILTERS}
        value={filter}
        onChange={setFilter}
        renderLabel={(opt) => t(FILTER_LABEL_KEY[opt])}
      />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* Offline with cached workspaces still on screen — slim stale banner */}
        {loaded && loadError && companies.length > 0 && (
          <StaleBanner onRetry={onRefresh} />
        )}

        {/* List body */}
        {!loaded ? (
          <View style={{ gap: 10 }}>
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} height={56} radius={radii.lg} />
            ))}
          </View>
        ) : loadError && companies.length === 0 ? (
          // Connection failed with nothing cached — an honest error card,
          // never the "Welcome aboard" funnel.
          <ConnErrorCard onRetry={onRefresh} />
        ) : visible.length === 0 ? (
          companies.length === 0 ? (
            (() => {
              // Mobile is read+approve, authoring lives on the web.
              // Funnel: subscribed → "open web dashboard"; not yet →
              // "choose a plan" (in-app IAP) then web. Plan check
              // covers both the Stripe-side plan field on the
              // tenant and the IAP-side entitlement on the user.
              const planActive = !!me && isCanonicalPaidPlan(me.tenant.plan);
              const cta = workspaceEmptyState({ platform: Platform.OS, planActive });
              const secondary = cta.secondary;
              const runEmptyAction = (target: "web" | "plans") => {
                if (!isCurrentVisit()) return;
                if (target === "web") return openWithRetry("empty.openWeb", () => openExternalUrl(WEB_DASHBOARD_URL));
                else router.push("/settings/plans");
              };
              return (
                <EmptyState
                  icon="workspaces"
                  title={t("empty.workspaceTitle")}
                  description={t(cta.descriptionKey)}
                  actionLabel={t(cta.primary.labelKey)}
                  onAction={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    return runEmptyAction(cta.primary.target);
                  }}
                  secondaryActionLabel={secondary ? t(secondary.labelKey) : undefined}
                  onSecondaryAction={
                    secondary
                      ? () => {
                          Haptics.selectionAsync();
                          return runEmptyAction(secondary.target);
                        }
                      : undefined
                  }
                />
              );
            })()
          ) : (
            <EmptyState
              icon="search_off"
              title={t("companies.noMatches")}
              description={t("companies.noMatchesDesc")}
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

            {/* Always-on jobs (comp 02) — real pipelines. The right column is
                derived in lib/pipelines.ts from fields the API actually
                sends (enabled / trigger / lastRunAt); see that file for why
                `status` and `lastRun` must never be read here again. */}
            {visibleJobs.length > 0 && (
              <>
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textMuted,
                    fontFamily: "Inter_400Regular",
                    paddingTop: 22,
                    paddingBottom: 2,
                  }}
                >
                  {t("companies.jobsTitle")}
                </Text>
                {visibleJobs.map((pl) => {
                  // An overdue or malformed next fire is not a previous run.
                  const due = pl.nextRunAt ? timeUntil(pl.nextRunAt) : null;
                  const caption = describeJob(due ? pl : { ...pl, nextRunAt: null });
                  const right = caption.labelKey ? t(caption.labelKey)
                    : caption.agoFrom ? timeAgo(caption.agoFrom) : due ?? "—";
                  const rightColor =
                    caption.tone === "warning"
                      ? colors.warning
                      : caption.tone === "muted"
                        ? colors.textMuted
                        : colors.textFaint;
                  return (
                    <View
                      key={pl.id}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        minHeight: 46,
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={{ flex: 1, fontSize: 14, color: colors.textPrimary, fontFamily: "Inter_400Regular" }}
                      >
                        {pl.name}
                      </Text>
                      <Text
                        style={{
                          fontSize: 11,
                          fontFamily: "Inter_400Regular",
                          color: rightColor,
                        }}
                      >
                        {right}
                      </Text>
                    </View>
                  );
                })}
              </>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// ─── Connection-error states (molten/ember per Ilık Grafit) ───────────────────────

/** Full error card — load failed and there's nothing cached to show. */
function ConnErrorCard({ onRetry }: { onRetry: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <GlassCard padding={0}>
      <View style={{ alignItems: "center", paddingVertical: 48, paddingHorizontal: 24 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface,
            marginBottom: 20,
            shadowColor: colors.danger,
            shadowOpacity: 0.06,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 0 },
            elevation: 1,
          }}
        >
          <Icon name="cloud_off" size={36} color={colors.danger} />
        </View>
        <Text
          style={{
            fontSize: 18,
            fontWeight: "700",
            color: colors.textPrimary,
            fontFamily: "SpaceGrotesk_700Bold",
            letterSpacing: 0,
            textAlign: "center",
            marginBottom: 8,
          }}
        >
          {t("common.connError")}
        </Text>
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            textAlign: "center",
            lineHeight: 20,
            maxWidth: 260,
            fontFamily: "Inter_400Regular",
          }}
        >
          {t("common.connErrorSub")}
        </Text>
        <Pressable
          cssInterop={false}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={t("common.retry")}
          style={({ pressed }) => ({
            opacity: pressed ? 0.7 : 1,
            marginTop: 20,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            borderRadius: radii.pill,
            backgroundColor: colors.surface,
            paddingVertical: 10,
            paddingHorizontal: 22,
          })}
        >
          <Icon name="refresh" size={16} color={colors.warning} />
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: colors.warning,
              fontFamily: "Inter_600SemiBold",
            }}
          >
            {t("common.retry")}
          </Text>
        </Pressable>
      </View>
    </GlassCard>
  );
}

/** Slim ember banner — load failed but cached data is still on screen. */
function StaleBanner({ onRetry }: { onRetry: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: radii.sm,
        backgroundColor: colors.surface,
        paddingVertical: 8,
        paddingHorizontal: 12,
        marginBottom: 12,
      }}
    >
      <Icon name="cloud_off" size={15} color={colors.warning} />
      <Text
        numberOfLines={2}
        style={{
          flex: 1,
          fontSize: 11.5,
          color: colors.warning,
          fontFamily: "Inter_500Medium",
        }}
      >
        {t("common.staleData")}
      </Text>
      <Pressable
        cssInterop={false}
        onPress={onRetry}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={t("common.retry")}
        style={({ pressed }) => ({
          opacity: pressed ? 0.7 : 1,
          borderRadius: radii.pill,
          paddingVertical: 4,
          paddingHorizontal: 10,
        })}
      >
        <Text
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: colors.warning,
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {t("common.retry")}
        </Text>
      </Pressable>
    </View>
  );
}
