import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { api } from "../lib/api";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { isDaemonChatSession, parseFinding, stepFindingWatch } from "../lib/relayChat";
import {
  forgetAllSessions,
  loadSeenFindingSeq,
  pruneSessionHistory,
  saveSeenFindingSeq,
  sealStoredChats,
  setSentAppActive,
} from "../lib/relayChatStorage";
import { presentFindingNotification } from "../lib/notifications";
import { SEALED_COMPANION, sealedSessions } from "../lib/sealedCompanion";
import { secureStorage } from "../lib/secureStorage";

/**
 * Finding notifications (FK-14). The user's daemon posts an `audit` event to
 * its "Braavo chat" relay session when a watched competitor page changes
 * ("Market Analyst: 1 change: …"). While the app is in the foreground this
 * watcher polls those sessions and shows new findings as an in-app banner;
 * tapping it opens the chat.
 *
 * Local notification: only through the existing expo-notifications module
 * and only if the user ALREADY granted permission (never prompts). JS does
 * not run in the background (no background-fetch module in this app), so a
 * local notification is posted only when a finding lands while the app is
 * not active (e.g. right as it is backgrounded); real background delivery
 * would need a server push for audit events.
 *
 * Also owns daemon-chat device housekeeping: history of ended or vanished
 * sessions is pruned on each successful session list, and everything is
 * cleared on sign-out.
 */

const WATCH_INTERVAL_MS = 30_000;
const BANNER_MS = 10_000;
const MAX_WATCHED = 3;

interface Banner {
  sessionId: string;
  label?: string;
  source: string | null;
  text: string;
  more: number;
}

export function FindingBanner() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const token = useAppStore((s) => s.token);
  const [banner, setBanner] = useState<Banner | null>(null);
  const seenRef = useRef(new Map<string, number | null>());
  const busyRef = useRef(false);
  const hadTokenRef = useRef(false);

  // Messages in the form of an earlier version are sealed, whether or not their chat is opened again.
  useEffect(() => { void sealStoredChats(); }, []);

  // Changed marks of sent messages are written a moment later, and at once when the app leaves the front.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setSentAppActive(state === "active"));
    return () => sub.remove();
  }, []);

  // Sign-out: nothing of this account's daemon chats stays on the device.
  useEffect(() => {
    if (token) {
      hadTokenRef.current = true;
      return;
    }
    seenRef.current.clear();
    setBanner(null);
    if (hadTokenRef.current) {
      hadTokenRef.current = false;
      void forgetAllSessions();
    }
  }, [token]);

  const tick = useCallback(async () => {
    if (!token || busyRef.current) return;
    busyRef.current = true;
    const owner = getAuthSessionSnapshot();
    try {
      const { sessions } = await api.listRelaySessions(token);
      const live = sessions.filter((s) => s.status !== "ended");
      // Ended or vanished sessions: drop their stored thread + cursor.
      void pruneSessionHistory(new Set(live.map((s) => s.sessionId)));
      const chats = live.filter(isDaemonChatSession).slice(0, MAX_WATCHED);
      for (const chat of chats) {
        // A readable finding in a session this phone knows as sealed did not come from the computer.
        if (SEALED_COMPANION && await sealedSessions(secureStorage, { tenantId: owner.tenantId!, userId: owner.userId! }).has(chat.sessionId)) continue;
        if (!isAuthSessionCurrent(owner)) return;
        let seen = seenRef.current.get(chat.sessionId);
        if (seen === undefined) seen = await loadSeenFindingSeq(chat.sessionId);
        const poll = await api.pollRelayEvents(token, chat.sessionId, seen ?? 0);
        const { findings, nextSeen } = stepFindingWatch(seen, poll);
        seenRef.current.set(chat.sessionId, nextSeen);
        if (nextSeen !== seen) void saveSeenFindingSeq(chat.sessionId, nextSeen);
        const latest = findings[findings.length - 1];
        if (!latest) continue;
        const { source, text } = parseFinding(latest.summary);
        const title = source ? t("relayFinding.titleFrom", { source }) : t("relayFinding.title");
        setBanner({ sessionId: chat.sessionId, label: chat.label, source, text, more: findings.length - 1 });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (AppState.currentState !== "active") {
          void presentFindingNotification(title, text, chat.sessionId);
        }
      }
    } catch {
      // Offline / relay unreachable — try again on the next tick.
    } finally {
      busyRef.current = false;
    }
  }, [token, t]);

  // Foreground-only polling (stops in background; resumes on return).
  useEffect(() => {
    if (!token) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      void tick();
      timer = setInterval(() => void tick(), WATCH_INTERVAL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", (state) => (state === "active" ? start() : stop()));
    return () => {
      stop();
      sub.remove();
    };
  }, [token, tick]);

  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(null), BANNER_MS);
    return () => clearTimeout(timer);
  }, [banner]);

  if (!token || !banner) return null;

  const title = banner.source ? t("relayFinding.titleFrom", { source: banner.source }) : t("relayFinding.title");
  const open = () => {
    const q = new URLSearchParams();
    q.set("surface", "cli");
    if (banner.label) q.set("label", banner.label);
    setBanner(null);
    router.push(`/companion/chat/${banner.sessionId}?${q.toString()}` as never);
  };

  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", top: insets.top + 8, left: 12, right: 12 }}
    >
      <View
        accessibilityLiveRegion="polite"
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 10,
          padding: 14,
          borderRadius: 16,
          backgroundColor: colors.surface,
          shadowColor: "#000",
          shadowOpacity: 0.18,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        }}
      >
        <Pressable
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={`${title}. ${banner.text}. ${t("relayFinding.open")}`}
          style={{ flex: 1, minWidth: 0 }}
        >
          <Text numberOfLines={1} style={{ fontFamily: "Inter_600SemiBold", fontSize: 13.5, color: colors.textPrimary }}>
            {banner.more > 0 ? `${title} (+${banner.more})` : title}
          </Text>
          <Text numberOfLines={2} style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textSecondary, marginTop: 3, lineHeight: 18 }}>
            {banner.text}
          </Text>
          <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 12, color: colors.primary, marginTop: 6 }}>
            {t("relayFinding.open")}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setBanner(null)}
          accessibilityRole="button"
          accessibilityLabel={t("relayFinding.dismiss")}
          hitSlop={10}
          style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 16, color: colors.textFaint }}>✕</Text>
        </Pressable>
      </View>
    </View>
  );
}
