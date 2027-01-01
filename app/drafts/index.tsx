import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, ApiError, type Draft, type Company } from "../../lib/api";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { getDraftPresentation } from "../../lib/presentationLabels";
import { canDecideDraft, canSendDraft, draftContent, draftDecisionConfirmed, draftExtras, draftTime, draftTimeKey } from "../../lib/draftPresentation";
import { brief, named } from "../../lib/exactText";

import { timeAgo } from "../../lib/timeAgo";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { StatusDot } from "../../components/StatusDot";
import { EmptyState } from "../../components/EmptyState";
import { ExactText } from "../../components/ExactText";
import { Skeleton } from "../../components/Skeleton";
import { Pill } from "../../components/Pill";
import { Button } from "../../components/Button";
import { FilterPills } from "../../components/FilterPills";
import { ReportOutputRow } from "../../components/ReportOutput";
import { KeptMediaBox } from "../../components/KeptMedia";
import { mediaIdOf } from "../../lib/keptMedia";
import { formatDate, useT, errorMessage } from "../../lib/i18n";

export default function DraftsScreen() {
  const { colors } = useTheme();
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);
  // The workspace on the screen now, for an answer that arrives after another one was chosen.
  const selected = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const currentRequest = ++requestId.current;
    try {
      const cs = await api.listCompanies(token);
      if (currentRequest !== requestId.current) return;
      setCompanies(cs);
      const target = cs.some((c) => c.id === activeCompanyId)
        ? activeCompanyId
        : cs[0]?.id ?? null;
      selected.current = target;
      setActiveCompanyId(target);
      if (target) {
        const ds = await api.listDrafts(token, target);
        if (currentRequest === requestId.current) setDrafts(ds);
      } else {
        setDrafts([]);
      }
    } catch {
      // ignore
    } finally {
      if (currentRequest === requestId.current) setLoaded(true);
    }
  }, [token, activeCompanyId]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const activeCompany = companies.find((c) => c.id === activeCompanyId);
  const pendingCount = drafts.filter((d) => canDecideDraft(d.status, activeCompany?.status)).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />

      {/* Header — title + pending badge in the subtitle slot */}
      <BackHeader
        title={
          <View style={{ gap: 2 }}>
            <Text
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontSize: 26,
                fontWeight: "700",
                color: colors.textPrimary,
                letterSpacing: 0,
                textTransform: "uppercase",
                lineHeight: 28,
              }}
            >
              {t("nav.drafts")}
            </Text>
            {loaded && pendingCount > 0 && (
              <Text
                style={{
                  fontFamily: "Inter_400Regular",
                  fontSize: 11,
                  color: colors.textFaint,
                  letterSpacing: 0,
                }}
              >
                {t("drafts.awaitingReview", { n: pendingCount })}
              </Text>
            )}
          </View>
        }
      />

      {companies.length > 0 && (
        <FilterPills
          options={companies.map((c) => c.id)}
          value={activeCompanyId ?? companies[0]!.id}
          onChange={(companyId) => {
            if (companyId === activeCompanyId) return;
            ++requestId.current;
            setDrafts([]);
            setLoaded(false);
            selected.current = companyId;
            setActiveCompanyId(companyId);
          }}
          renderLabel={(companyId) => companies.find((c) => c.id === companyId)?.name ?? companyId}
        />
      )}

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {!loaded ? (
          <View style={{ gap: 12 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={168} radius={20} />
            ))}
          </View>
        ) : drafts.length === 0 ? (
          <GlassCard style={{ marginTop: 8 }}>
            <EmptyState
              icon="article"
              title={t("drafts.noDrafts")}
              description={t("drafts.emptyDesc")}
            />
          </GlassCard>
        ) : (
          <View style={{ gap: 12 }}>
            {drafts.map((d) => (
              <DraftCard
                key={d.id}
                draft={d}
                companyStatus={activeCompany?.status}
                onDecide={async (send) => {
                  if (!token || !canDecideDraft(d.status, activeCompany?.status) || (send && !canSendDraft(d, activeCompany?.status))) return;
                  try {
                    const outcome = await withOfflineFallback((opts) =>
                      api.approveDraft(token, d.id, send, opts, d.updatedAt),
                    );
                    if (!outcome.ran) return;
                    if (!draftDecisionConfirmed(send, outcome.result.status)) {
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                      Alert.alert(
                        t(send ? "drafts.sendNotCompletedTitle" : "common.error"),
                        t(send ? "drafts.sendNotCompletedBody" : "drafts.actionFailed"),
                      );
                    } else {
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    }
                    if (selected.current === activeCompanyId) await load();
                  } catch (e) {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                    const changed = e instanceof ApiError && e.status === 409 && e.code === "DRAFT_CHANGED";
                    Alert.alert(t("common.error"), changed ? t("drafts.changed") : errorMessage(e, t("drafts.actionFailed")));
                    // A refusal can also touch the draft, and only the version now stored can be approved.
                    if (selected.current === activeCompanyId) await load();
                  }
                }}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function DraftCard({
  draft,
  companyStatus,
  onDecide,
}: {
  draft: Draft;
  companyStatus: Company["status"] | undefined;
  onDecide: (send: boolean) => void | Promise<void>;
}) {
  const { colors } = useTheme();
  const t = useT();
  const isPending = draft.status === "PENDING";
  const canDecide = canDecideDraft(draft.status, companyStatus);
  const canSend = canSendDraft(draft, companyStatus);
  const presentation = getDraftPresentation(draft.status);
  const { text: message, tags, rest } = draftContent(draft.content);
  const extras = draftExtras(draft);
  const time = draftTime(draft);
  const media = mediaIdOf(draft.content);
  const parts = ([["text", message], ["tags", tags], ["fields", rest], ["extras", extras]] as const)
    .flatMap(([part, text]) => text === null || text === undefined ? [] : [{ part, text, start: brief(text) }]);
  // What was opened, not that something was: a draft that changed meanwhile is opened again.
  const whole = JSON.stringify([message, tags, rest, extras]);
  // The version on the screen. A dialog that was asked about another one approves nothing.
  const version = JSON.stringify([whole, draft.title, draft.channel, draft.type, draft.scheduledAt, draft.updatedAt]);
  const shown = useRef<string | null>(version);
  useEffect(() => {
    shown.current = version;
    return () => { shown.current = null; };
  }, [version]);
  const [opened, setOpened] = useState<string | null>(null);
  const read = opened === whole || parts.every(part => part.start.whole);
  const textStyle = { color: colors.textSecondary, fontSize: 13, lineHeight: 19.5, fontFamily: "Inter_400Regular" } as const;

  // Channel pill tone: linkedin/blog → plasma (purple slot), else arc (cyan slot)
  const channelTone: "cyan" | "purple" =
    /linkedin/i.test(draft.channel ?? "") || /blog/i.test(draft.channel ?? "")
      ? "purple"
      : "cyan";

  const confirm = (send: boolean) => {
    Alert.alert(
      send ? t("drafts.publishConfirmTitle") : t("drafts.approveConfirmTitle"),
      send
        ? t("drafts.publishConfirmBody")
        : t("drafts.approveConfirmBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: send ? t("drafts.publish") : t("drafts.approve"),
          onPress: () => {
            if (shown.current !== version) return Alert.alert(t("common.error"), t("drafts.changed"));
            return onDecide(send);
          },
        },
      ],
    );
  };

  return (
    <GlassCard padding={17}>
      {/* Row 1: channel pill + status dot + time */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <Pill tone={channelTone}>{draft.channel ? named(draft.channel) : t("drafts.channelUnspecified")}</Pill>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <StatusDot
            status={presentation.dotStatus}
            size={6}
          />
          <Text
            style={{
              fontSize: 11,
              color: colors.textFaint,
              textTransform: "capitalize",
              fontFamily: "Inter_400Regular",
            }}
          >
            {t(presentation.labelKey)}
          </Text>
        </View>

        <View style={{ flex: 1 }} />

        <Text
          style={{
            fontSize: 11,
            color: colors.textFaint,
            fontFamily: "Inter_400Regular",
          }}
        >
          {timeAgo(draft.createdAt)}
        </Text>
      </View>

      <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular", marginBottom: 4 }}>
        {t(draft.type === "EMAIL" ? "approvals.artifactKind.email" : draft.type === "SOCIAL_POST" ? "approvals.artifactKind.social_post" : "approvals.artifactKind.content")}
      </Text>
      {time ? (
        <Text style={{ fontSize: 12, color: colors.textSecondary, fontFamily: "Inter_400Regular", marginBottom: 4 }}>
          {t(draftTimeKey(draft.status))} {formatDate(time, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
        </Text>
      ) : null}

      {/* Title */}
      {draft.title && (
        <ExactText
          line
          prose
          text={draft.title}
          style={{
            color: colors.textPrimary,
            fontSize: 14.5,
            fontFamily: "Inter_500Medium",
            fontWeight: "500",
            marginBottom: 4,
            letterSpacing: 0,
          }}
        />
      )}

      {/* All that is approved or sent, with a bar at the start; a long draft opens in place. */}
      <View
        style={{
          borderStartWidth: 2,
          borderStartColor: colors.primary,
          paddingStart: 11,
          marginBottom: canDecide ? 0 : 2,
          gap: 8,
        }}
      >
        {parts.length === 0 ? <Text style={textStyle}>{t("drafts.previewUnavailable")}</Text> : null}
        {parts.map(({ part, text, start }) => (
          <View key={part}>
            {part === "tags" ? <Text style={{ color: colors.textFaint, fontSize: 11, fontFamily: "Inter_400Regular" }}>{t("drafts.tags")}</Text> : null}
            <ExactText
              dir={part === "fields" || part === "extras" ? "ltr" : "auto"}
              prose={part === "text"}
              text={read || start.whole ? text : `${start.text}…`}
              style={textStyle}
            />
          </View>
        ))}
      </View>
      {!read && (
        <Button variant="ghost" onPress={() => setOpened(whole)} style={{ marginTop: 10 }} fullWidth>
          {t("drafts.showAll")}
        </Button>
      )}

      {/* The kept picture or video of the draft. A long list fetches by itself only for drafts that still wait. */}
      {media ? <View style={{ marginTop: 10 }}><KeptMediaBox key={media} id={media} onPress={!isPending} /></View> : null}

      <ReportOutputRow target={`draft:${draft.id}`} />

      {/* Action row — only for pending drafts whose whole text is on the screen */}
        {canDecide && read && (
        <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
          {canSend && (
            <Button
              variant="primary"
              onPress={() => confirm(true)}
              style={{ flex: 1 }}
              fullWidth
            >
              {t("drafts.publish")}
            </Button>
          )}
          <Button
            variant="ghost"
            onPress={() => confirm(false)}
            style={{ flex: 1 }}
            fullWidth
          >
            {t("drafts.approve")}
          </Button>
        </View>
      )}
      {isPending && !canDecide && (
        <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: 10 }}>
          {t("drafts.actionsUnavailable")}
        </Text>
      )}
    </GlassCard>
  );
}
