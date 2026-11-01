import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Notifications from "expo-notifications";
import { useAppStore } from "../../lib/store";
import { api } from "../../lib/api";

import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Toggle } from "../../components/Toggle";
import { useT } from "../../lib/i18n";

/**
 * Channel rows reference i18n keys, not literal strings, so the
 * component can resolve them at render time against the active locale
 * (the constant lives at module scope, so it cannot call `useT()`
 * directly). The `labelKey` / `descriptionKey` values map 1-to-1 to
 * keys in `lib/i18n.ts` under the `notifications.*` namespace.
 */
const CHANNELS: Array<{
  key: "approvals" | "risks" | "runs" | "drafts";
  labelKey: string;
  descriptionKey: string;
  icon: string;
  tone: "amber" | "red" | "cyan" | "purple";
}> = [
  {
    key: "approvals",
    labelKey: "notifications.approvals",
    descriptionKey: "notifications.approvalsDesc",
    icon: "verified_user",
    tone: "amber",
  },
  {
    key: "risks",
    labelKey: "notifications.riskShield",
    descriptionKey: "notifications.riskShieldDesc",
    icon: "shield",
    tone: "red",
  },
  {
    key: "runs",
    labelKey: "notifications.pipelineRuns",
    descriptionKey: "notifications.pipelineRunsDesc",
    icon: "play_circle",
    tone: "cyan",
  },
  {
    key: "drafts",
    labelKey: "notifications.drafts",
    descriptionKey: "notifications.draftsDesc",
    icon: "article",
    tone: "purple",
  },
];




export default function NotificationsSettings() {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  const TONE_BG: Record<string, string> = {
    amber: colors.surface,
    red: colors.surface,
    cyan: colors.selected,
    purple: colors.selected,
  };
  const TONE_FG: Record<string, string> = {
    amber: colors.warning,
    red: colors.danger,
    cyan: colors.primary,
    purple: colors.secondary,
  };
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [systemGranted, setSystemGranted] = useState<boolean | null>(null);
  const [prefs, setPrefs] = useState<Record<string, boolean>>({
    approvals: true,
    risks: true,
    runs: false,
    drafts: false,
  });
  const [loaded, setLoaded] = useState(false);
  const mounted = useRef(false);
  const permissionQuery = useRef(0);
  const focusedOnce = useRef(false);

  const refreshSystemPermission = useCallback(async () => {
    const query = ++permissionQuery.current;
    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (mounted.current && query === permissionQuery.current) setSystemGranted(status === "granted");
    } catch {
      // A failed readonly query must not crash the screen or request permission.
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshSystemPermission();
    });
    return () => {
      mounted.current = false;
      permissionQuery.current++;
      sub.remove();
    };
  }, [refreshSystemPermission]);

  useEffect(() => {
    void refreshSystemPermission();
    if (!token) return;
    api
      .getNotificationPrefs(token)
      .then((p) => setPrefs(p as unknown as Record<string, boolean>))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, [token, refreshSystemPermission]);

  useFocusEffect(useCallback(() => {
    // The mount/token effect already performs the first read.
    if (focusedOnce.current) void refreshSystemPermission();
    focusedOnce.current = true;
    return () => { permissionQuery.current++; };
  }, [refreshSystemPermission]));

  const setPref = (key: string, value: boolean) => {
    setPrefs((p) => ({ ...p, [key]: value }));
    if (!token) return;
    api
      .updateNotificationPrefs(token, { [key]: value } as never)
      .catch(() => {
        setPrefs((p) => ({ ...p, [key]: !value }));
      });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={t("notifications.title")} />

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            paddingHorizontal: 4,
            paddingBottom: 16,
            lineHeight: 19,
            fontFamily: "Inter_400Regular",
          }}
        >
          {t("notifications.intro")}
        </Text>

        {systemGranted === false && (
          <GlassCard
            tint={colors.surface}
            borderColor={colors.warning + "4D"}
            padding={12}
            style={{
              marginBottom: 16,
              flexDirection: largeText ? "column" : "row",
              alignItems: largeText ? "stretch" : "center",
              gap: 10,
            }}
          >
            <Icon name="notifications_off" size={18} color={colors.warning} />
            <Text
              style={{
                flex: largeText ? undefined : 1,
                fontSize: 12,
                color: colors.textSecondary,
                fontFamily: "Inter_400Regular",
              }}
            >
              {t("notifications.osOffBanner")}
            </Text>
            <Pressable
              onPress={() => Linking.openSettings()}
              hitSlop={8}
              style={largeText ? { alignSelf: "flex-start" } : undefined}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: colors.cyanLight,
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                {t("notifications.openSettings")}
              </Text>
            </Pressable>
          </GlassCard>
        )}

        <GlassCard padding={0}>
          {CHANNELS.map((ch, i) => (
            <View
              key={ch.key}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 14,
                paddingVertical: 14,
                borderBottomWidth: i === CHANNELS.length - 1 ? 0 : 1,
                borderBottomColor: colors.glassBorder,
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  backgroundColor: TONE_BG[ch.tone],
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name={ch.icon} size={18} color={TONE_FG[ch.tone]} />
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: colors.textPrimary,
                    fontFamily: "Inter_600SemiBold",
                  }}
                >
                  {t(ch.labelKey)}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textMuted,
                    marginTop: 2,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {t(ch.descriptionKey)}
                </Text>
              </View>
              <Toggle
                value={!!prefs[ch.key]}
                onValueChange={(v) => setPref(ch.key, v)}
                disabled={!loaded || systemGranted === false}
                accessibilityLabel={t(ch.labelKey)}
              />
            </View>
          ))}
        </GlassCard>

        <Text
          style={{
            color: colors.textFaint,
            fontSize: 11,
            marginTop: 16,
            textAlign: "center",
            fontFamily: "Inter_400Regular",
            lineHeight: 16,
          }}
        >
          {t("notifications.footer")}
        </Text>
      </ScrollView>
    </View>
  );
}
