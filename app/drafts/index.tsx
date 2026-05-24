import { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Draft, type Company } from "../../lib/api";
import { colors } from "../../lib/theme";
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
import { useT } from "../../lib/i18n";

export default function DraftsScreen() {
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

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={t("nav.drafts")} />

      {companies.length > 0 && (
        <FilterPills
          options={filterOptions}
          value={activeName}
          onChange={(v) => {
            const target = companies.find((c) => c.name === v);
            setActiveCompanyId(target?.id ?? companies[0]?.id ?? null);
          }}
        />
      )}

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {!loaded ? (
          <View style={{ gap: 12 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={160} radius={20} />
            ))}
          </View>
        ) : drafts.length === 0 ? (
          <GlassCard>
            <EmptyState
              icon="article"
              title={t("drafts.noDrafts")}
              description="When pipelines produce content, it lands here for review."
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
                    await api.approveDraft(token, d.id, send);
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    await load();
                  } catch (e) {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                    Alert.alert("Error", e instanceof Error ? e.message : "Failed");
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
  const isPending = draft.status === "DRAFT";
  const channelTone =
    /linkedin/i.test(draft.channel) || /blog/i.test(draft.channel)
      ? "purple"
      : "cyan";

  const confirm = (send: boolean) => {
    Alert.alert(
      send ? "Publish draft?" : "Approve draft?",
      send
        ? "This will send the content to its channel immediately."
        : "Approves but doesn't send — you can publish from the web later.",
      [
        { text: "Cancel", style: "cancel" },
        { text: send ? "Publish" : "Approve", onPress: () => onDecide(send) },
      ],
    );
  };

  return (
    <GlassCard>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <Pill tone={channelTone}>{draft.channel}</Pill>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <StatusDot
            status={draft.status === "DRAFT" ? "paused" : "completed"}
            size={6}
          />
          <Text
            style={{
              fontSize: 11,
              color: colors.textMuted,
              textTransform: "capitalize",
              fontFamily: "Inter_500Medium",
            }}
          >
            {draft.status.toLowerCase()}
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

      {draft.title && (
        <Text
          style={{
            color: colors.textPrimary,
            fontSize: 15,
            fontFamily: "Inter_600SemiBold",
            fontWeight: "600",
            marginBottom: 6,
          }}
        >
          {draft.title}
        </Text>
      )}
      <Text
        numberOfLines={2}
        style={{
          color: colors.textMuted,
          fontSize: 12,
          lineHeight: 19,
          fontFamily: "Inter_400Regular",
        }}
      >
        {draft.content}
      </Text>

      {isPending && (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
          <Button
            variant="ghost"
            onPress={() => confirm(false)}
            icon="check"
            style={{ flex: 1 }}
            fullWidth
          >
            Approve
          </Button>
          <Button onPress={() => confirm(true)} icon="send" style={{ flex: 1 }} fullWidth>
            Publish
          </Button>
        </View>
      )}
    </GlassCard>
  );
}
