import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type RelaySession } from "../../lib/api";
import { relayStatusTone } from "../../lib/companion";
import { colors } from "../../lib/theme";
import { timeAgo } from "../../lib/timeAgo";
import { useT } from "../../lib/i18n";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Pill } from "../../components/Pill";
import { StatusDot } from "../../components/StatusDot";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";

const SURFACE_ICON: Record<RelaySession["surface"], string> = {
  desktop: "desktop_windows",
  cli: "terminal",
};

/** One local session row. Tapping pushes to the detail screen, carrying the
 *  static metadata (surface/label/cwd) as query params — there is no
 *  GET /relay/sessions/:id, only the list + the poll, so the detail screen
 *  gets its header content from the row that opened it and its LIVE status
 *  from the event stream (see app/companion/[id].tsx). */
function SessionRow({
  session,
  onPress,
}: {
  session: RelaySession;
  onPress: () => void;
}) {
  const t = useT();
  const tone = relayStatusTone(session.status);
  const statusLabel = t(`companion.status.${session.status}`);

  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${session.label ?? session.surface}, ${statusLabel}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <GlassCard padding={15} style={{ marginBottom: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              backgroundColor: "rgba(59,130,246,0.10)",
              borderWidth: 1,
              borderColor: colors.glassBorder,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name={SURFACE_ICON[session.surface]} size={19} color={colors.cyanBright} />
          </View>

          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "Inter_600SemiBold",
                fontSize: 14.5,
                color: colors.textPrimary,
              }}
            >
              {session.label ?? session.surface}
            </Text>
            {session.cwd ? (
              <Text
                numberOfLines={1}
                style={{
                  fontFamily: "SpaceMono_400Regular",
                  fontSize: 10.5,
                  color: colors.textFaint,
                  marginTop: 2,
                }}
              >
                {session.cwd}
              </Text>
            ) : null}
          </View>

          <View style={{ alignItems: "flex-end", gap: 4 }}>
            <Pill
              tone={tone}
              leading={session.status === "running" ? <StatusDot status="running" size={6} ping /> : undefined}
            >
              {statusLabel}
            </Pill>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 10, color: colors.textFaint }}>
              {timeAgo(session.createdAt)}
            </Text>
          </View>

          <Icon name="chevron_right" size={18} color={colors.textFaint} />
        </View>
      </GlassCard>
    </Pressable>
  );
}

export default function CompanionListScreen() {
  const t = useT();
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  const [sessions, setSessions] = useState<RelaySession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.listRelaySessions(token);
      setSessions(res.sessions);
    } catch {
      // Relay unreachable / offline — keep last-good list rather than
      // blanking the screen (same posture as the runs list screens).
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
    router.push(`/companion/${s.sessionId}?${params.toString()}`);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />

      <BackHeader title={t("companion.title")} />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.cobaltGlow} />
        }
      >
        {!loaded ? (
          <View style={{ gap: 12 }}>
            <Skeleton height={84} radius={20} />
            <Skeleton height={84} radius={20} />
          </View>
        ) : sessions.length === 0 ? (
          <GlassCard style={{ marginTop: 8 }}>
            <EmptyState
              icon="devices"
              title={t("companion.emptyTitle")}
              description={t("companion.emptyDesc")}
            />
          </GlassCard>
        ) : (
          sessions.map((s) => (
            <SessionRow key={s.sessionId} session={s} onPress={() => openSession(s)} />
          ))
        )}
      </ScrollView>
    </View>
  );
}
