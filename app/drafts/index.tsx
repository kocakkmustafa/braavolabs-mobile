import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Draft, type Company } from "../../lib/api";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { getDraftPresentation } from "../../lib/presentationLabels";

import { timeAgo } from "../../lib/timeAgo";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { StatusDot } from "../../components/StatusDot";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { Pill } from "../../components/Pill";
import { Button } from "../../components/Button";
import { FilterPills } from "../../components/FilterPills";
import { ReportOutputRow } from "../../components/ReportOutput";
import { useT, errorMessage } from "../../lib/i18n";

export default function DraftsScreen() {
  const { colors } = useTheme();
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const cs = await api.listCompanies(token);
      setCompanies(cs);
      const target = activeCompanyId ?? cs[0]?.id ?? null;
      setActiveCompanyId(target);
      if (target) {
        const ds = await api.listDrafts(token, target);
        setDrafts(ds);
      } else {
        setDrafts([]);
      }
    } catch {
      // ignore
    } finally {
      setLoaded(true);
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

  const filterOptions: string[] = ["ALL", ...companies.map((c) => c.name)];
  const activeName =
    activeCompanyId === null
      ? "ALL"
      : companies.find((c) => c.id === activeCompanyId)?.name ?? "ALL";

  const pendingCount = drafts.filter((d) => d.status === "DRAFT").length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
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
          options={filterOptions}
          value={activeName}
          onChange={(v) => {
            const target = companies.find((c) => c.name === v);
            setActiveCompanyId(target?.id ?? companies[0]?.id ?? null);
          }}
          // Only the synthetic "ALL" sentinel is translated; the rest are
          // real company names (user data) and render verbatim.
          renderLabel={(opt) => (opt === "ALL" ? t("drafts.filterAll") : opt)}
        />
      )}

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cobaltGlow}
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
                onDecide={async (send) => {
                  if (!token) return;
                  try {
                    const outcome = await withOfflineFallback((opts) =>
                      api.approveDraft(token, d.id, send, opts),
                    );
                    if (!outcome.ran) return;
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    await load();
                  } catch (e) {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                    Alert.alert(t("common.error"), errorMessage(e, t("drafts.actionFailed")));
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
  onDecide,
}: {
  draft: Draft;
  onDecide: (send: boolean) => void | Promise<void>;
}) {
  const { colors } = useTheme();
  const t = useT();
  const isPending = draft.status === "DRAFT";
  const presentation = getDraftPresentation(draft.status);

  // Channel pill tone: linkedin/blog → plasma (purple slot), else arc (cyan slot)
  const channelTone: "cyan" | "purple" =
    /linkedin/i.test(draft.channel) || /blog/i.test(draft.channel)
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
          onPress: () => onDecide(send),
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
        <Pill tone={channelTone}>{draft.channel}</Pill>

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

      {/* Title */}
      {draft.title && (
        <Text
          style={{
            color: colors.textPrimary,
            fontSize: 14.5,
            fontFamily: "Inter_500Medium",
            fontWeight: "500",
            marginBottom: 4,
            letterSpacing: 0,
          }}
        >
          {draft.title}
        </Text>
      )}

      {/* Run · channel mono note — mirrors "run_7f3a · agent:content" in the mock */}
      {draft.pipelineRunId ? (
        <Text
          style={{
            fontSize: 12,
            color: colors.textFaint,
            fontFamily: "Inter_400Regular",
            marginBottom: 10,
          }}
        >
          {`${draft.pipelineRunId} · agent:${draft.channel.toLowerCase()}`}
        </Text>
      ) : null}

      {/* Preview text with arc left-border */}
      <View
        style={{
          borderLeftWidth: 2,
          borderLeftColor: colors.cobaltGlow,
          paddingLeft: 11,
          marginBottom: isPending ? 0 : 2,
        }}
      >
        <Text
          numberOfLines={2}
          style={{
            color: colors.textSecondary,
            fontSize: 13,
            lineHeight: 19.5,
            fontFamily: "Inter_400Regular",
          }}
        >
          {draft.content}
        </Text>
      </View>

      <ReportOutputRow target={`draft:${draft.id}`} />

      {/* Action row — only for pending drafts */}
      {isPending && (
        <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
          <Button
            variant="primary"
            onPress={() => confirm(true)}
            style={{ flex: 1 }}
            fullWidth
          >
            {t("drafts.publish")}
          </Button>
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
    </GlassCard>
  );
}
