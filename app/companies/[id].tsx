import { TEAM_ROOMS, TeamRoom } from "../../components/TeamRoom";
import { MEMORY_API } from "../../lib/memoryApi";
import { MemoryApiPanel } from "../../components/MemoryApiPanel";
import { SAVED_MEMORY_READ } from "../../lib/savedMemory";
import { SavedMemory } from "../../components/SavedMemory";
import { MemoryConsent, MemoryReviewContext } from "../../components/MemoryConsent";
import { MEMORY_CONSENT_PREVIEW } from "../../lib/memoryConsent";
import { BrandMascot } from "../../components/BrandMascot";
import { COMPANY_MASCOT } from "../../lib/brandMotion";
import { useTheme } from "../../lib/useTheme";
import { useRevealAboveKeyboard } from "../../lib/useRevealAboveKeyboard";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, OfflineBlockedError, type CompanyActivityItem, type Company, type Pipeline } from "../../lib/api";
import { describeAction, radii } from "../../lib/theme";
import { initials } from "../../lib/format";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { StatusDot } from "../../components/StatusDot";
import { Pill } from "../../components/Pill";
import { CompanyActivityRow } from "../../components/CompanyActivityRow";
import { PipelineRow } from "../../components/PipelineRow";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { SectionHead } from "../../components/SectionHead";
import { AgentModelSection } from "../../components/AgentModelSection";
import { LimitRaiseSection } from "../../components/LimitRaiseSection";
import { ModelLimitsSection } from "../../components/ModelLimitsSection";
import { useT, useLocale, errorMessage } from "../../lib/i18n";
import { getAgentActivity } from "../../lib/agentPresentation";
import { getCompanyPresentation, getPrimitiveLabel } from "../../lib/presentationLabels";

export default function CompanyDetail() {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  const t = useT();
  const locale = useLocale();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  const [company, setCompany] = useState<
    (Company & { agents: any[]; pipelines: Pipeline[] }) | null
  >(null);
  const [logs, setLogs] = useState<CompanyActivityItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [acting, setActing] = useState(false);
  // MAL-08: a choice the limit refuses opens the raise below; a refresh or another limit makes the money sections read again.
  const [raiseRequest, setRaiseRequest] = useState(0);
  const [moneyRead, setMoneyRead] = useState(0);

  const source = useContext(MemoryReviewContext);
  const [memoryUnavailable, setMemoryUnavailable] = useState(false);
  const activeReview = MEMORY_CONSENT_PREVIEW && !memoryUnavailable && token && company?.id === id &&
    company.status === "ACTIVE" ? source : null;
  const previousReview = useRef<typeof source>(null);
  useLayoutEffect(() => {
    if (previousReview.current !== activeReview) previousReview.current?.cancel();
    previousReview.current = activeReview;
  }, [activeReview]);

  const load = useCallback(async () => {
    if (!token || !id) return;
    await Promise.all([
      api.getCompany(token, id).then(next => {
        if (MEMORY_CONSENT_PREVIEW || SAVED_MEMORY_READ) {
          if (next?.id !== id || next.status !== "ACTIVE") previousReview.current?.cancel();
          setMemoryUnavailable(false);
        }
        setCompany(next);
      }).catch(() => {
        // Cached company details are not evidence of current review access.
        if (MEMORY_CONSENT_PREVIEW || SAVED_MEMORY_READ) {
          previousReview.current?.cancel();
          setMemoryUnavailable(true);
        }
      }),
      api
        // nextCursor is ignored on purpose: only the first N items are shown.
        .companyActivity(token, id, 10)
        .then((d) => setLogs(d.items ?? []))
        .catch(() => {}),
    ]);
    setLoaded(true);
  }, [token, id]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setMoneyRead(n => n + 1);
    await load();
    setRefreshing(false);
  }, [load]);

  const setStatus = async (next: "ACTIVE" | "PAUSED") => {
    if (!token || !id || acting) return;
    if (!((company?.status === "ACTIVE" && next === "PAUSED") ||
          (company?.status === "PAUSED" && next === "ACTIVE"))) return;
    setActing(true);
    try {
      const updated = await api.setCompanyStatus(token, id, next);
      if (updated?.success !== true || updated.status !== next) {
        throw new Error("COMPANY_STATUS_RESPONSE");
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (updated.status !== "ACTIVE") previousReview.current?.cancel();
      setCompany((prev) => (prev ? { ...prev, status: updated.status } : prev));
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), e instanceof OfflineBlockedError ? t("chat.errOfflineBlocked") : errorMessage(e, t("companyDetail.updateStatusFailed")));
    } finally {
      setActing(false);
    }
  };

  const archive = () => {
    if (!token || !id) return;
    Alert.alert(
      t("companyDetail.archiveTitle"),
      t("companyDetail.archiveBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("companyDetail.archive"),
          style: "destructive",
          onPress: async () => {
            setActing(true);
            try {
              await api.archiveCompany(token, id);
              previousReview.current?.cancel();
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              router.back();
            } catch (e) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
              Alert.alert(t("common.error"), errorMessage(e, t("companyDetail.archiveFailed")));
            } finally {
              setActing(false);
            }
          },
        },
      ],
    );
  };

  const { scroll: limitScroll, section: limitSection } = useRevealAboveKeyboard();
  const isActive = company?.status === "ACTIVE";
  const presentation = getCompanyPresentation(company?.status);
  const agentCount = company?.agents?.length ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />

      {/* header — back + company name + status sub-line (status dot · N agents) */}
      <BackHeader
        title={
          loaded && company ? (
            <View style={{ gap: 2 }}>
              <Text
                numberOfLines={largeText ? undefined : 1}
                style={{
                  fontFamily: "SpaceGrotesk_700Bold",
                  fontWeight: "700",
                  fontSize: 20,
                  color: colors.textPrimary,
                  letterSpacing: 0,
                }}
              >
                {company.name}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <StatusDot
                  status={presentation.dotStatus}
                  size={7}
                />
                <Text
                  style={{
                    fontSize: 12,
                    color: isActive ? colors.secondary : colors.textMuted,
                    fontFamily: "Inter_400Regular",
                    letterSpacing: 0,
                    flexShrink: 1,
                    minWidth: 0,
                  }}
                >
                  {t(presentation.labelKey)}
                  {agentCount > 0 ? ` · ${t("companyDetail.agentCount", { n: agentCount })}` : ""}
                </Text>
              </View>
            </View>
          ) : undefined
        }
      />

      {/* The number pad for the new limit must not cover the field or its button. Android's edge-to-edge window does not get
          shorter by itself; iOS adds the room below the content and brings the field into view. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView
        {...limitScroll}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 40,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {!loaded ? (
          <>
            <Skeleton height={120} radius={radii.lg} style={{ marginBottom: 12 }} />
            <Skeleton height={80} radius={radii.lg} style={{ marginBottom: 12 }} />
            <Skeleton height={160} radius={radii.lg} />
          </>
        ) : !company ? (
          <EmptyState icon="workspaces" title={t("companies.notFound")} />
        ) : (
          <>
            {TEAM_ROOMS && token && company.id === id && company.status === "ACTIVE" && <TeamRoom company={id} />}
            {SAVED_MEMORY_READ && token && !memoryUnavailable && !refreshing && !acting &&
              company.id === id && company.status === "ACTIVE" && (MEMORY_API ? <MemoryApiPanel companyId={id} companyName={company.name} /> : <SavedMemory companyId={id} />)}
            {activeReview && !MEMORY_API && (
              <MemoryConsent company={company} />
            )}
            {/* Description + primitives card */}
            {company.description && (
              <GlassCard style={{ marginBottom: 16 }}>
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textSecondary,
                    lineHeight: 20,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {company.description}
                </Text>
                {company.primitives?.length > 0 && (
                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      gap: 6,
                      marginTop: 12,
                    }}
                  >
                    {company.primitives.map((p: string, i: number) => (
                      <Pill key={p} tone={i === 0 ? "cyan" : i === 1 ? "purple" : "muted"} uppercase={false}>
                        {getPrimitiveLabel(p, t, locale)}
                      </Pill>
                    ))}
                  </View>
                )}
              </GlassCard>
            )}

            {/* Agents — 2-column steel cards (mock: agent name + current activity) */}
            {agentCount > 0 && (
              <>
                {COMPANY_MASCOT ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ flex: 1 }}><SectionHead title={t("companyDetail.agents")} /></View>
                    <BrandMascot state="idle" size={32} />
                  </View>
                ) : (
                  <SectionHead title={t("companyDetail.agents")} />
                )}
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 10,
                    marginBottom: 4,
                  }}
                >
                  {company.agents.map((agent: any) => (
                    <AgentCard
                      key={agent.id ?? agent.name}
                      name={agent.name ?? agent.type ?? t("companyDetail.agentFallback")}
                      activity={getAgentActivity(agent.currentActivity, agent.status, t)}
                      running={
                        agent.status === "RUNNING" ||
                        agent.currentActivity != null
                      }
                    />
                  ))}
                </View>
              </>
            )}

            {token && company.id === id ? <ModelLimitsSection token={token} companyId={id} key={`limits-${id}-${moneyRead}`} /> : null}
            {token && company.id === id ? (
              <AgentModelSection
                key={`agent-models-${id}`} token={token} companyId={id} refreshKey={moneyRead}
                onRaise={() => setRaiseRequest(n => n + 1)}
                onPause={company.status === "ACTIVE" ? () => setStatus("PAUSED") : undefined}
              />
            ) : null}
            {token && company.id === id ? (
              <View {...limitSection}>
                <LimitRaiseSection token={token} companyId={id} key={`raise-${id}`} openRequest={raiseRequest} refreshKey={moneyRead} onLimitChanged={() => setMoneyRead(n => n + 1)} />
              </View>
            ) : null}

            {/* Live activity — node list */}
            {logs.length > 0 && (
              <>
                <SectionHead title={t("companyDetail.liveActivity")} />
                <View style={{ gap: 0, marginBottom: 16 }}>
                  {logs.map((log, i, arr) => (
                    <ActivityNode
                      key={log.id}
                      log={log}
                      isLast={i === arr.length - 1}
                    />
                  ))}
                </View>
              </>
            )}

            {/* Pause / Activity ghost-button row (Ilık Grafit: .btn-ghost pair) */}
            {(company.status === "ACTIVE" || company.status === "PAUSED") && (
              <View style={{ flexDirection: "row", gap: 10, marginBottom: 20 }}>
                {company.status === "ACTIVE" ? (
                  <Button
                    variant="ghost"
                    onPress={() => setStatus("PAUSED")}
                    icon="pause"
                    loading={acting}
                    style={{ flex: 1 }}
                    fullWidth
                  >
                    {t("companyDetail.pause")}
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    onPress={() => setStatus("ACTIVE")}
                    icon="play_arrow"
                    loading={acting}
                    style={{ flex: 1 }}
                    fullWidth
                  >
                    {t("companyDetail.resume")}
                  </Button>
                )}
              </View>
            )}

            {/* Pipelines / workflows */}
            {(company.pipelines ?? []).length > 0 && (
              <>
                <SectionHead title={t("companies.workflows")} />
                <GlassCard style={{ marginBottom: 16 }} padding={16}>
                  {company.pipelines.map((p, i, arr) => (
                    <PipelineRow
                      key={p.id}
                      pipeline={p}
                      isLast={i === arr.length - 1}
                    />
                  ))}
                </GlassCard>
              </>
            )}

            {/* Archive danger action — bottom, separate from main button row */}
            {company.status !== "ARCHIVED" && (
              <Button
                variant="danger"
                onPress={archive}
                icon="archive"
                disabled={acting}
                fullWidth
                style={{ marginTop: 4 }}
              >
                {t("companyDetail.archive")}
              </Button>
            )}
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/* ─── Agent card (2-col .steel-card .mkpi from mock) ─── */
function AgentCard({
  name,
  activity,
  running,
}: {
  name: string;
  activity: string;
  running: boolean;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  return (
    <View
      style={{
        flexBasis: largeText ? "100%" : "48%",
        flexGrow: 1,
        minWidth: 0,
        backgroundColor: colors.surface,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: running
          ? colors.warning + "40"
          : colors.glassBorder,
        padding: 14,
        // Arc rim-light on top edge
        overflow: "hidden",
      }}
    >
      {/* top arc-blue rim */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 16,
          right: 16,
          height: 1,
          backgroundColor: running
            ? colors.warning + "80"
            : colors.selected,
        }}
      />

      {/* Label row: agent name + running dot */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text
          style={{
            flex: 1,
            fontSize: 11,
            fontFamily: "Inter_600SemiBold",
            fontWeight: "600",
            color: colors.textFaint,
            letterSpacing: 0,
          }}
        >
          {name}
        </Text>
        {running && <StatusDot status="running" ping size={6} />}
      </View>

      {/* Current activity */}
      <Text
        numberOfLines={largeText ? undefined : 2}
        style={{
          fontSize: 13,
          fontFamily: "Inter_400Regular",
          fontWeight: "500",
          color: colors.textPrimary,
          marginTop: 8,
          lineHeight: 18,
        }}
      >
        {activity}
      </Text>
    </View>
  );
}

/* ─── Historical activity node row (Ilık Grafit .mnode from mock) ─── */
function ActivityNode({
  log,
  isLast,
}: {
  log: CompanyActivityItem;
  isLast: boolean;
}) {
  const { colors } = useTheme();
  const { tone } = describeAction(log.action, colors);

  return (
    <View style={{ flexDirection: "row", gap: 12, paddingVertical: 0 }}>
      {/* Vertical timeline rail */}
      <View
        style={{
          width: 28,
          alignItems: "center",
          paddingTop: 16,
        }}
      >
        {/* Node dot */}
        <StatusDot
          color={tone}
          size={8}
        />
        {/* Connector line */}
        {!isLast && (
          <View
            style={{
              flex: 1,
              width: 1,
              marginTop: 6,
              backgroundColor: colors.glassBorder,
              minHeight: 16,
            }}
          />
        )}
      </View>

      {/* Card */}
      <View style={{ flex: 1, paddingBottom: isLast ? 0 : 10 }}>
        <GlassCard
          padding={12}
          style={{
            borderColor: colors.glassBorder,
          }}
        >
          <CompanyActivityRow item={log} isLast />
        </GlassCard>
      </View>
    </View>
  );
}
