import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type RelaySession } from "../../lib/api";
import { relayStatusTone } from "../../lib/companion";

import { timeAgo } from "../../lib/timeAgo";
import { useT, errorMessage } from "../../lib/i18n";
import { BackHeader } from "../../components/BackHeader";
import { DrawerHost } from "../../components/DrawerHost";
import { StatusDot } from "../../components/StatusDot";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";

/**
 * v2 text-first restyle (comp 02 language): no framed cards, no icon
 * squares, no mesh — plain rows with hairline dividers, one status dot,
 * mono only for status/meta. Data flow is unchanged from the sealed
 * companion slice (list + poll; detail metadata rides as query params).
 */




function SessionRow({ session, onPress }: { session: RelaySession; onPress: () => void }) {
  const { colors } = useTheme();
  const TONE_COLOR: Record<ReturnType<typeof relayStatusTone>, string> = {
    cyan: colors.cyanLight,
    muted: colors.textFaint,
    red: colors.danger,
  };
  const t = useT();
  const tone = relayStatusTone(session.status);
  const statusLabel = t(`companion.status.${session.status}`);
  const sub = [session.surface, session.cwd, timeAgo(session.createdAt)]
    .filter(Boolean)
    .join(" · ");

  return (
    <Pressable
      cssInterop={false}
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${session.label ?? session.surface}, ${statusLabel}`}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 11,
        paddingVertical: 14,
        borderTopWidth: 1,
        borderTopColor: colors.glassBorder,
      })}
    >
      <View style={{ marginTop: 6 }}>
        <StatusDot
          {...(session.status === "running"
            ? { status: "running" as const, ping: true }
            : { color: TONE_COLOR[tone] })}
          size={7}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary }}
        >
          {session.label ?? session.surface}
        </Text>
        <Text
          numberOfLines={1}
          style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, marginTop: 2 }}
        >
          {sub}
        </Text>
      </View>
      <Text
        style={{
          fontFamily: "Inter_400Regular",
          fontSize: 11,
          color: TONE_COLOR[tone],
          marginTop: 4,
        }}
      >
        {statusLabel}
      </Text>
    </Pressable>
  );
}

export default function CompanionListScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  const [sessions, setSessions] = useState<RelaySession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.listRelaySessions(token);
      setSessions(res.sessions);
      setLoadError(null);
    } catch (e) {
      // Keep the last-good list, but do not present an outage as an empty account.
      setLoadError(errorMessage(e));
    } finally {
      setLoaded(true);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const openSession = (s: RelaySession) => {
    const params = new URLSearchParams();
    params.set("surface", s.surface);
    if (s.label) params.set("label", s.label);
    if (s.cwd) params.set("cwd", s.cwd);
    params.set("status", s.status);
    router.push(`/companion/${s.sessionId}?${params.toString()}` as never);
  };

  const running = sessions.filter((s) => s.status === "running").length;

  return (
    <DrawerHost side="right">
      <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
        <BackHeader title={t("companion.title")} />

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 4, paddingBottom: 40 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.cobaltGlow} />
          }
        >
          {loadError && sessions.length > 0 ? (
            <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 12 }}>
              {loadError}
            </Text>
          ) : null}
          {!loaded ? (
            <View style={{ gap: 12, paddingTop: 8 }}>
              <Skeleton height={48} radius={10} />
              <Skeleton height={48} radius={10} />
            </View>
          ) : sessions.length === 0 ? (
            <EmptyState
              icon="devices"
              title={loadError ? t("common.error") : t("companion.emptyTitle")}
              description={loadError ?? t("companion.emptyDesc")}
              actionLabel={loadError ? t("common.retry") : undefined}
              onAction={loadError ? load : undefined}
            />
          ) : (
            <>
              {/* comp 02: one quiet summary line above the list */}
              <Text
                style={{
                  fontFamily: "Inter_400Regular",
                  fontSize: 13,
                  color: colors.textMuted,
                  paddingBottom: 12,
                }}
              >
                {t("companion.summary", { total: String(sessions.length), running: String(running) })}
              </Text>
              {sessions.map((s) => (
                <SessionRow key={s.sessionId} session={s} onPress={() => openSession(s)} />
              ))}
            </>
          )}
        </ScrollView>
      </View>
    </DrawerHost>
  );
}
