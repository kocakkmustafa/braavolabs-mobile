import { useTheme } from "../../lib/useTheme";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useApprovalPhone } from "../../components/ApprovalPhone";
import { phoneMatches } from "../../lib/approvalRecipient";
import { AppState, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Redirect, useNavigation, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { api, ApiError, type RelaySession } from "../../lib/api";
import { SESSION_DIAGNOSTICS, companionScopeKey, relayStatusTone } from "../../lib/companion";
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




function SessionRow({ session, onPress, disabled, chat = false }: { session: RelaySession; disabled: boolean; onPress: () => void; chat?: boolean }) {
  const { colors } = useTheme();
  const TONE_COLOR: Record<ReturnType<typeof relayStatusTone>, string> = {
    cyan: colors.primary,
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
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${chat ? `${t("relayChat.sectionTitle")}: ${title}` : title}, ${statusLabel}`}
      style={({ pressed }) => ({
        opacity: disabled ? 0.55 : pressed ? 0.7 : 1,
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
  const navigation = useNavigation();
  const [owner] = useState(getAuthSessionSnapshot);
  const phone = useApprovalPhone();
  const [checkedPhone, setCheckedPhone] = useState<typeof phone>(null);
  const mounted = useRef(false);
  const confirmed = useRef<RelaySession[] | null>(null);
  const [sessions, setSessions] = useState<RelaySession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    const app = AppState.addEventListener("change", state => {
      if (state !== "active") setCheckedPhone(null);
    });
    const unsubscribe = navigation.addListener("blur", () => {
      confirmed.current = null;
      setCheckedPhone(null);
      setLoaded(false);
      setRefreshing(false);
    });
    return () => { mounted.current = false; confirmed.current = null; app.remove(); unsubscribe(); };
  }, [navigation]);

  const current = useCallback(() => mounted.current && navigation.isFocused() &&
    currentScope.current === scope && isAuthSessionCurrent(owner), [navigation, currentScope, scope, owner]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const token = getAuthSessionSnapshot().token;
    if (!token || !current() || signal?.aborted) return;
    try {
      const candidate = SESSION_DIAGNOSTICS && phoneMatches(phone, owner) ? phone : null;
      const res = await api.listRelaySessions(token, { signal });
      if (!current() || signal?.aborted) return;
      const ids = new Set<string>();
      if (!Array.isArray(res.sessions)) throw new ApiError(502, t("common.serverError"));
      for (const row of res.sessions) {
        if (typeof row?.sessionId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(row.sessionId) ||
            ids.has(row.sessionId) || (row.label != null && typeof row.label !== "string") ||
            (row.surface !== "cli" && row.surface !== "desktop") ||
            (row.status !== "active" && row.status !== "ended")) {
          throw new ApiError(502, t("common.serverError"));
        }
        ids.add(row.sessionId);
      }
      const rows = res.sessions.slice();
      confirmed.current = rows;
      setCheckedPhone(candidate);
      setSessions(rows);
      setDenied(false);
      setLoadError(null);
    } catch (e) {
      if (!current() || signal?.aborted) return;
      confirmed.current = null;
      setCheckedPhone(null);
      // Keep transient failures readable, but never retain a denied list.
      const accessDenied = e instanceof ApiError && (e.status === 401 || e.status === 403);
      if (accessDenied) setSessions([]);
      setDenied(accessDenied);
      setLoadError(accessDenied && SESSION_DIAGNOSTICS ? t("common.error") : errorMessage(e));
      throw e; // Let the foreground poll apply its bounded retry delay.
    } finally {
      if (current() && !signal?.aborted) setLoaded(true);
    }
  }, [current, t, phone, owner]);

  const { refresh } = useFocusPoll(load, { intervalMs: 10000 });

  const onRefresh = useCallback(async () => {
    if (!current()) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await refresh();
    if (current()) setRefreshing(false);
  }, [current, refresh]);

  const openSession = (s: RelaySession) => {
    if (!current() || confirmed.current !== sessions) return;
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

  // Only the original server-confirmed enrollment. Relay records cannot
  // prove device presence, and delegation/status requires the owner handle.
  const enrolled = SESSION_DIAGNOSTICS && checkedPhone === phone && phoneMatches(phone, owner) &&
    isAuthSessionCurrent(owner) && AppState.currentState === "active";
  const running = sessions.filter((s) => s.status === "active").length;
  const desktop = sessions.filter(s => s.status === "active" && s.surface === "desktop").length;
  const { chats, others } = splitDaemonChatSessions(sessions);

  return (
    <DrawerHost side="right">
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <BackHeader title={t("companion.title")} />

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 4, paddingBottom: 40 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          {SESSION_DIAGNOSTICS && loaded && (denied || !loadError) && (
            <View style={{ gap: 4, paddingVertical: 12 }}>
              <Text style={{ fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                {t("settings.compPairTitle")}
              </Text>
              <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, lineHeight: 19 }}>
                {denied ? t("companion.accountDenied") : t("companion.recordCheck", { desktop, cli: running - desktop })}
              </Text>
              {!denied && (
                <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, lineHeight: 19 }}>
                  {enrolled ? t("pair.enrolled") : t("companion.unverified")}
                </Text>
              )}
              {!denied && desktop === 0 && (
                <Text style={{ color: colors.textSecondary, lineHeight: 19 }}>{t("companion.checkDesktop")}</Text>
              )}
            </View>
          )}
          {loaded && loadError && sessions.length > 0 ? (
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
                onAction={loadError ? refresh : undefined}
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
              {!SESSION_DIAGNOSTICS && !loadError && <Text
                style={{
                  fontFamily: "Inter_400Regular",
                  fontSize: 13,
                  color: colors.textMuted,
                  paddingBottom: 12,
                }}
              >
                {t("companion.summary", { total: String(sessions.length), running: String(running) })}
              </Text>}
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
                  <SessionRow disabled={!!loadError} session={s} chat={i < chats.length} onPress={() => openSession(s)} />
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </View>
    </DrawerHost>
  );
}
