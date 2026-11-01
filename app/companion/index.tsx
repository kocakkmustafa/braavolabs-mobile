import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { api, type RelaySession } from "../../lib/api";
import { companionScopeKey, relayStatusTone } from "../../lib/companion";
import { daemonChatHost, isDaemonChatSession, splitDaemonChatSessions } from "../../lib/relayChat";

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




function SessionRow({ session, onPress, chat = false }: { session: RelaySession; onPress: () => void; chat?: boolean }) {
  const { colors } = useTheme();
  const TONE_COLOR: Record<ReturnType<typeof relayStatusTone>, string> = {
    cyan: colors.cyanLight,
    muted: colors.textFaint,
    red: colors.danger,
  };
  const t = useT();
  const tone = relayStatusTone(session.status);
  const statusLabel = t(`companion.status.${session.status}`);
  // Daemon chat rows (plan 1.4) lead with the host instead of the raw label.
  const title = chat ? daemonChatHost(session.label) ?? t("relayChat.title") : session.label ?? session.surface;
  const sub = (chat ? [t("relayChat.chatBadge"), timeAgo(session.createdAt)] : [session.surface, session.cwd, timeAgo(session.createdAt)])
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
      accessibilityLabel={`${chat ? `${t("relayChat.sectionTitle")}: ${title}` : title}, ${statusLabel}`}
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
        <StatusDot color={TONE_COLOR[tone]} size={7} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary }}
        >
          {title}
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
  const generation = useAppStore(s => s.sessionGeneration);
  const userId = useAppStore(s => s.user?.id ?? null);
  const tenantId = useAppStore(s => s.tenantId);
  const hydrated = useAppStore(s => s.hydrated);
  const token = useAppStore(s => s.token);
  const scope = companionScopeKey({ generation, userId, tenantId });
  const currentScope = useRef(scope);
  currentScope.current = scope;
  if (!hydrated) return null;
  if (!token || !userId || !tenantId) return <Redirect href="/(auth)/login" />;
  return <CompanionListBody key={scope} scope={scope} currentScope={currentScope} />;
}

export function CompanionListBody({ scope, currentScope }: { scope: string; currentScope: { current: string } }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && currentScope.current === scope;

  const [sessions, setSessions] = useState<RelaySession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !current()) return;
    const owner = getAuthSessionSnapshot();
    try {
      const res = await api.listRelaySessions(token);
      if (!current() || !isAuthSessionCurrent(owner)) return;
      setSessions(res.sessions);
      setLoadError(null);
    } catch (e) {
      if (!current() || !isAuthSessionCurrent(owner)) return;
      // Keep the last-good list, but do not present an outage as an empty account.
      setLoadError(errorMessage(e));
    } finally {
      if (current() && isAuthSessionCurrent(owner)) setLoaded(true);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    if (!current()) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    if (current()) setRefreshing(false);
  }, [load]);

  const openSession = (s: RelaySession) => {
    if (!current()) return;
    // Labels/cwd are fetched under the detail screen's current owner. Daemon
    // chat sessions open the chat view, which needs the label for its host
    // name; the raw feed stays reachable from its header (Activity).
    if (isDaemonChatSession(s)) {
      const q = new URLSearchParams({ surface: s.surface });
      if (s.label) q.set("label", s.label);
      router.push(`/companion/chat/${s.sessionId}?${q.toString()}` as never);
      return;
    }
    router.push(`/companion/${s.sessionId}` as never);
  };

  const running = sessions.filter((s) => s.status === "active").length;
  const { chats, others } = splitDaemonChatSessions(sessions);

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
            <>
              <EmptyState
                icon="devices"
                title={loadError ? t("common.error") : t("companion.emptyTitle")}
                description={loadError ?? t("companion.emptyDesc")}
                actionLabel={loadError ? t("common.retry") : undefined}
                onAction={loadError ? load : undefined}
              />
              {loadError ? null : (
                <Text
                  style={{
                    fontFamily: "Inter_400Regular",
                    fontSize: 13,
                    color: colors.textFaint,
                    lineHeight: 19,
                    textAlign: "center",
                    paddingHorizontal: 12,
                  }}
                >
                  {t("relayChat.emptyHint")}
                </Text>
              )}
            </>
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
              {/* Chat with your computer (plan 1.4): daemon chat sessions first. */}
              <View style={{ paddingBottom: 12 }}>
                <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 14.5, color: colors.textPrimary }}>
                  {t("relayChat.sectionTitle")}
                </Text>
                <Text
                  style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, color: colors.textMuted, lineHeight: 18, marginTop: 2 }}
                >
                  {chats.length > 0 ? t("relayChat.sectionDesc") : t("relayChat.emptyHint")}
                </Text>
              </View>
              {[...chats, ...others].map((s, i) => (
                <View key={s.sessionId} style={i === chats.length && chats.length > 0 ? { marginTop: 18 } : undefined}>
                  <SessionRow session={s} chat={i < chats.length} onPress={() => openSession(s)} />
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </View>
    </DrawerHost>
  );
}
