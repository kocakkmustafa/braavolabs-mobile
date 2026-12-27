import { useTheme } from "../../lib/useTheme";
import { useCallback, useMemo, useLayoutEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { workspaceEmptyState } from "../../lib/workspaceEmptyState";
import { apiFetch, RUN_LOCATION, api, isCanonicalPaidPlan, type Company, type Pipeline, type UserMe } from "../../lib/api";
import { radii } from "../../lib/theme";
import { wordScale } from "../../lib/buttonRow";
import { timeAgo, timeUntil } from "../../lib/timeAgo";
import { confirmedFailurePauses, describeJob, SHOW_SCHEDULE_FAILURE_PAUSE } from "../../lib/pipelines";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { checkLocationLabel, inspectSchedule, locationLabel, SCHEDULE_LOCATION, scheduleDisclosure, serverSchedule } from "../../lib/scheduleDisclosure";
import { getLocale, useT } from "../../lib/i18n";
import { CompanyBuilder } from "../../components/CompanyBuilder";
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

// The legacy unfiltered pipeline route only returns one tenant company.
// Bound concurrency and reject an entire company response on a scope mismatch.
async function workspacePipelines(token: string, companies: Company[], current: () => boolean) {
  const ids = [...new Set(companies.map(c => c.id))];
  const rows: Pipeline[] = [];
  let partial = false;
  for (let start = 0; start < ids.length; start += 4) {
    if (!current()) return null;
    const batch = await Promise.all(ids.slice(start, start + 4).map(async id => {
      if (typeof id !== "string" || !id.trim() || id.trim() !== id) return null;
      const items = await api.listPipelines(token, id).catch(() => null);
      return Array.isArray(items) && items.every(item => item?.companyId === id) ? items : null;
    }));
    for (const items of batch) {
      if (items) rows.push(...items);
      else partial = true;
    }
  }
  return { rows, partial };
}

export default function CompaniesScreen() {
  const { fontScale, width } = useWindowDimensions();
  // Large text: the header scrolls with the list, as on the home screen.
  const largeText = fontScale >= 1.5;
  const { colors } = useTheme();
  const token = useAppStore((s) => s.token);
  const navigation = useNavigation();
  const { openWithRetry, isCurrentVisit, updateLinkContext } = useDisclosureLink(navigation);
  const generation = useAppStore(s => s.sessionGeneration);
  const tenantId = useAppStore(s => s.tenantId);
  const userId = useAppStore(s => s.user?.id);
  const router = useRouter();
  const t = useT();

  const [companies, setCompanies] = useState<Company[]>([]);
  type Job = Pick<Pipeline, "id" | "companyId" | "name" | "enabled" | "trigger" | "lastRunAt" | "nextRunAt"> & { serverDispatch: boolean };
  const [pipelines, setPipelines] = useState<Job[]>([]);
  const [failurePauses, setFailurePauses] = useState<Set<Job> | null>(null);
  const [me, setMe] = useState<UserMe | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  const observe = SCHEDULE_LOCATION && RUN_LOCATION && process.env.EXPO_PUBLIC_MOCK !== "1";
  const offline = useAppStore(s => s.offlineMode);
  const inspection = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [result, setResult] = useState<{ job: Job; value: Awaited<ReturnType<typeof inspectSchedule>> } | null>(null);
  const clearInspection = useMemo(() => () => {
    inspection.current++;
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
    setResult(null);
  }, []);
  const inspect = async (job: Job) => {
    if (!observe || !token || offline) return;
    clearInspection();
    const seq = inspection.current;
    const owner = getAuthSessionSnapshot();
    const current = () => seq === inspection.current && navigation.isFocused() &&
      AppState.currentState === "active" && owner.token === token && isAuthSessionCurrent(owner);
    const value = await inspectSchedule(job, path => apiFetch(path, { token, cache: "no-store", redirect: "error", expectedStatus: 200 }), current);
    if (!current()) return;
    setResult({ job, value });
    if (value) timer.current = setTimeout(() => {
      if (seq === inspection.current) clearInspection();
    }, Math.max(0, value.until - Date.now()));
  };

  const loadSeq = useRef(0);
  useLayoutEffect(() => {
    if (!SHOW_SCHEDULE_FAILURE_PAUSE && !observe) return;
    const invalidate = () => {
      clearInspection();
      loadSeq.current++;
      setFailurePauses(null);
    };
    const off = navigation.addListener("blur", invalidate);
    const sub = AppState.addEventListener("change", state => { if (state !== "active") invalidate(); });
    return () => { off(); sub.remove(); invalidate(); setPipelines([]); };
  }, [navigation, token, generation, tenantId, userId, observe, offline, clearInspection]);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    if (observe) clearInspection();
    const seq = ++loadSeq.current;
    const owner = getAuthSessionSnapshot();
    if (SHOW_SCHEDULE_FAILURE_PAUSE) setFailurePauses(null);
    try {
      const [data, profile, legacy, scheduled] = await Promise.all([
        api.listCompanies(token),
        api.me(token).catch(() => null),
        SHOW_SCHEDULE_FAILURE_PAUSE ? null : api.listPipelines(token).catch(() => null),
        // Scheduled jobs carry the live scheduler's real nextRunAt; merged
        // below so the jobs list can say "in 4h" instead of only "6d ago".
        api.listScheduledPipelines(token).catch(() => null),
      ]);
      if (seq !== loadSeq.current) return;
      if (!Array.isArray(data)) throw new Error("Invalid workspace list");
      const current = () => seq === loadSeq.current && !signal?.aborted && navigation.isFocused() &&
        AppState.currentState === "active" && owner.token === token && isAuthSessionCurrent(owner) &&
        getAuthSessionSnapshot().token === token;
      const scoped = SHOW_SCHEDULE_FAILURE_PAUSE ? await workspacePipelines(token, data, current) : null;
      if (seq !== loadSeq.current || (SHOW_SCHEDULE_FAILURE_PAUSE && !current())) return;
      const pipes = scoped ? scoped.rows : legacy;
      updateLinkContext(!data.length && profile?.tenant?.plan?.trim() ? profile.tenant.plan : null);
      setCompanies(data);
      setMe(profile);
      const workspaceIds = new Set(data.map(c => c.id));
      const jobs = Array.isArray(pipes) ? pipes.filter(p => workspaceIds.has(p.companyId)) : null;
      const schedule = Array.isArray(scheduled) ? scheduled : null;
      if (jobs) {
        const nextById = new Map<string, Pipeline | null>();
        for (const entry of schedule ?? []) {
          nextById.set(entry.id, nextById.has(entry.id) ? null : entry);
        }
        // The legacy list covers only the first workspace. The scheduled feed
        // covers all of them. Never fill in a failed scoped policy read.
        if (!SHOW_SCHEDULE_FAILURE_PAUSE) {
          const known = new Set(jobs.map(job => job.id));
          for (const entry of nextById.values()) {
            if (entry && workspaceIds.has(entry.companyId) && !known.has(entry.id)) {
              jobs.push({ ...entry, trigger: "SCHEDULED" });
            }
          }
        }
        const active = new Set(data.filter(c => c.status === "ACTIVE").map(c => c.id));
        const rows = jobs.map(p => {
          const entry = nextById.get(p.id);
          const { id, companyId, name, enabled, trigger, lastRunAt } = p;
          return { id, companyId, name, enabled, trigger, lastRunAt,
            serverDispatch: active.has(companyId) && enabled === true && (!trigger || trigger.toUpperCase() === "SCHEDULED") &&
              entry?.companyId === companyId && serverSchedule(entry),
            nextRunAt: entry && entry.companyId === companyId ? entry.nextRunAt : null };
        });
        setPipelines(rows);
        if (SHOW_SCHEDULE_FAILURE_PAUSE && schedule && owner.userId && owner.tenantId) {
          const confirmed = confirmedFailurePauses(jobs, schedule);
          // Tie the reason to this exact rendering, never to a cached pipeline ID.
          setFailurePauses(new Set(rows.filter(row => confirmed.has(row.id))));
        }
      } else {
        // Keep only still-relevant cached jobs. A previous next run is no longer confirmed.
        setPipelines(previous => previous.filter(p => workspaceIds.has(p.companyId))
          .map(p => ({ ...p, serverDispatch: false, nextRunAt: null })));
      }
      const missingSchedule = !schedule && jobs?.some(p => p.enabled !== false && p.trigger?.toUpperCase() === "SCHEDULED");
      setLoadError(data.length ? !jobs || !!scoped?.partial || !!missingSchedule : !profile?.tenant?.plan?.trim());
    } catch (error) {
      // A denied workspace list cannot authorize display of earlier job rows.
      if (seq === loadSeq.current) {
        updateLinkContext(null);
        const status = (error as { status?: number } | null)?.status;
        if (SHOW_SCHEDULE_FAILURE_PAUSE && (status === 401 || status === 403 || status === 404)) {
          setCompanies([]);
          setPipelines([]);
        } else {
          setPipelines(previous => previous.map(p => ({ ...p, serverDispatch: false, nextRunAt: null })));
        }
        setLoadError(true);
      }
    } finally {
      if (seq === loadSeq.current) setLoaded(true);
    }
  }, [token, updateLinkContext, navigation, observe, clearInspection]);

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

  const top = (
    <>
      {/* Page header — "Workspaces" + count subtitle (mhead pattern) */}
      <Header
        expanded={largeText}
        titleScale={wordScale(t("nav.companiesTitle"), 26, width - 40, fontScale)}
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
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {!largeText && top}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {largeText && <View style={{ marginHorizontal: -16 }}>{top}</View>}
        {observe && offline && (
          <Text style={{ color: colors.textMuted }}>{locationLabel(getLocale(), null, true)}</Text>
        )}
        {/* Offline with cached workspaces still on screen — slim stale banner */}
        {loaded && loadError && companies.length > 0 && (
          <StaleBanner onRetry={onRefresh} />
        )}

        {loaded && !loadError && token && (
          <CompanyBuilder
            key={JSON.stringify([generation, tenantId, userId])}
            owner={{ generation, token, tenantId, userId: userId ?? null }}
            onCreated={() => void load()}
          />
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
                  const failed = SHOW_SCHEDULE_FAILURE_PAUSE && failurePauses?.has(pl);
                  const right = failed ? t("job.failurePause") : caption.labelKey ? t(caption.labelKey)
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
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={1} style={{ fontSize: 14, color: colors.textPrimary, fontFamily: "Inter_400Regular" }}>
                          {pl.name}
                        </Text>
                        {observe && !offline && pl.serverDispatch && due && !loadError && (
                          <Pressable accessibilityRole="button" disabled={offline} onPress={() => inspect(pl)}>
                            <Text style={{ color: colors.textPrimary }}>
                              {checkLocationLabel(getLocale())}
                            </Text>
                            <Text style={{ color: colors.textMuted }}>
                              {locationLabel(getLocale(), result?.job === pl ? result.value : null, offline)}
                            </Text>
                          </Pressable>
                        )}
                        {pl.serverDispatch && due && (
                          <Text style={{ fontSize: 12, color: colors.textMuted }}>
                            {scheduleDisclosure(getLocale())}
                          </Text>
                        )}
                      </View>
                      <Text
                        style={{
                          fontSize: 11,
                          fontFamily: "Inter_400Regular",
                          color: failed ? colors.warning : rightColor,
                          ...(failed ? { flexShrink: 1, maxWidth: "55%" } : {}),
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
      </KeyboardAvoidingView>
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
