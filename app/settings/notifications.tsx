import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Notifications from "expo-notifications";
import { getAuthSessionSnapshot, useAppStore } from "../../lib/store";
import { NOTIFICATION_TOOLS, hasPushSessionAuthority } from "../../lib/notifications";
import { api } from "../../lib/api";

import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { HomeWidgetRow } from "../../components/HomeWidget";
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
  type Prefs = Awaited<ReturnType<typeof api.getNotificationPrefs>>;
  const generation = useAppStore(s => s.sessionGeneration);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<number | null>(null);
  const [permissionError, setPermissionError] = useState(false);
  const [saving, setSaving] = useState(false);
  const testing = useRef(false);
  const [pendingTest, setPendingTest] = useState(false);
  const [test, setTest] = useState<{ generation: number; query: number; label: string } | null>(null);
  const confirmed = useRef<Prefs | null>(null);
  const request = useRef(0);
  const [grantQuery, setGrantQuery] = useState(0);
  const focused = useRef(false);
  const mounted = useRef(false);
  const permissionQuery = useRef(0);
  const focusedOnce = useRef(false);

  const refreshSystemPermission = useCallback(async () => {
    const query = ++permissionQuery.current;
    setSystemGranted(null);
    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (mounted.current && query === permissionQuery.current) {
        setPermissionError(false);
        setGrantQuery(query);
        setSystemGranted(status === "granted");
      }
    } catch {
      if (mounted.current && query === permissionQuery.current) {
        setPermissionError(true);
        setSystemGranted(null);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshSystemPermission();
      else { permissionQuery.current++; setSystemGranted(null); }
    });
    return () => {
      mounted.current = false;
      permissionQuery.current++;
      sub.remove();
    };
  }, [refreshSystemPermission]);

  const current = useCallback(() => mounted.current &&
    generation === getAuthSessionSnapshot().generation, [generation]);

  // Read back even after a failed write: the server may have applied it
  // before the connection dropped. Never guess the previous value.
  const sync = useCallback(async (patch?: Partial<Prefs>) => {
    if (!current()) return;
    const bearer = getAuthSessionSnapshot().token;
    if (!bearer) return;
    const seq = ++request.current;
    const valid = () => current() && seq === request.current;
    confirmed.current = null;
    setFailed(null);
    setSaving(!!patch);
    if (!patch) { setPrefs(null); setLoaded(false); }
    try {
      if (patch) {
        try { await api.updateNotificationPrefs(bearer, patch); }
        catch { /* The authenticated read below resolves ambiguous writes. */ }
        if (!valid()) return;
      }
      const next = await api.getNotificationPrefs(getAuthSessionSnapshot().token!);
      if (!valid()) return;
      if (CHANNELS.some(({ key }) => typeof next?.[key] !== "boolean")) throw new Error();
      confirmed.current = next;
      setPrefs(next);
      setLoaded(true);
      setFailed(!!patch && (Object.keys(patch) as (keyof Prefs)[]).some(key => patch[key] !== next[key]) ? seq : null);
    } catch {
      if (!valid()) return;
      setPrefs(null);
      setLoaded(false);
      setFailed(seq);
    } finally {
      if (valid()) setSaving(false);
    }
  }, [current]);

  useEffect(() => {
    void refreshSystemPermission();
  }, [token, refreshSystemPermission]);

  useEffect(() => {
    void sync();
    return () => { request.current++; confirmed.current = null; };
  }, [sync]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (focusedOnce.current) void refreshSystemPermission();
    focusedOnce.current = true;
    return () => { focused.current = false; permissionQuery.current++; };
  }, [refreshSystemPermission]));

  const save = (patch: Partial<Prefs>) => {
    if (!focused.current || !prefs || prefs !== confirmed.current ||
        systemGranted !== true || grantQuery !== permissionQuery.current) return;
    void sync(patch);
  };

  const diagnose = async () => {
    if (!current() || !focused.current || !prefs || confirmed.current !== prefs || testing.current ||
        systemGranted !== true || grantQuery !== permissionQuery.current || !token ||
        token !== getAuthSessionSnapshot().token || !hasPushSessionAuthority(token)) return;
    testing.current = true;
    setPendingTest(true);
    const show = (label: string) => {
      if (current() && focused.current && grantQuery === permissionQuery.current) {
        setTest({ generation, query: grantQuery, label });
      }
    };
    show("common.loading");
    try {
      const { result } = await api.testNotification(token);
      show(result === "accepted" ? "notifications.accepted" : result === "limited"
        ? "notifications.limited" : "notifications.unconfirmed");
    } catch {
      show("notifications.unconfirmed");
    } finally {
      testing.current = false;
      if (mounted.current) setPendingTest(false);
    }
  };

  const modes = [
    { label: "notifications.all", values: { approvals: true, risks: true, runs: true, drafts: true } },
    { label: "notifications.decisionsOnly", values: { approvals: true, risks: false, runs: false, drafts: false } },
    { label: "notifications.silent", values: { approvals: false, risks: false, runs: false, drafts: false } },
  ];
  const disabled = !loaded || !!saving || systemGranted !== true;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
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
              accessibilityRole="button"
              style={largeText ? { alignSelf: "flex-start" } : undefined}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: colors.primary,
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                {t("notifications.openSettings")}
              </Text>
            </Pressable>
          </GlassCard>
        )}

        {(failed || permissionError) && (
          <View style={{ marginBottom: 12 }}>
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>{t("common.error")}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("common.retry")}
              style={{ minHeight: 44, justifyContent: "center" }}
              onPress={() => {
                if (!focused.current || !current()) return;
                if (permissionError) void refreshSystemPermission();
                if (failed === request.current && !saving) void sync();
              }}>
              <Text style={{ color: colors.primary }}>{t("common.retry")}</Text>
            </Pressable>
          </View>
        )}
        {!prefs && !failed && <Text style={{ color: colors.textMuted }}>{t("common.loading")}</Text>}
        {NOTIFICATION_TOOLS && prefs && (
          <View style={{ gap: 8, marginBottom: 16 }}>
            <View style={{ flexDirection: largeText ? "column" : "row", flexWrap: "wrap", gap: 8 }}>
              {modes.map(({ label, values }) => {
                const selected = CHANNELS.every(({ key }) => prefs[key] === values[key]);
                return (
                  <Pressable key={label} accessibilityRole="button" accessibilityLabel={t(label)}
                    accessibilityState={{ selected, disabled }} disabled={disabled}
                    onPress={() => { if (!selected) save(values); }}
                    style={{ justifyContent: "center", minHeight: 44, paddingHorizontal: 12, borderRadius: 12,
                      backgroundColor: selected ? colors.selected : colors.surface, opacity: disabled ? 0.55 : 1 }}>
                    <Text style={{ color: selected ? colors.primary : colors.textPrimary, fontFamily: "Inter_600SemiBold" }}>{t(label)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {systemGranted === true && token && (
              <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, lineHeight: 19 }}>
                {hasPushSessionAuthority(token)
                  ? t("notifications.localCheck", { n: CHANNELS.filter(({ key }) => prefs[key]).length })
                  : t("notifications.sessionMissing")}
              </Text>
            )}
          </View>
        )}
        {NOTIFICATION_TOOLS && prefs && typeof prefs.suppressWhenDesktopActive === "boolean" && (
          <GlassCard padding={16}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Text style={{ flex: 1, color: colors.textPrimary }}>{t("notifications.desktopQuiet")}</Text>
              <Toggle value={prefs.suppressWhenDesktopActive} disabled={disabled}
                accessibilityLabel={t("notifications.desktopQuiet")}
                onValueChange={v => save({ suppressWhenDesktopActive: v })} />
            </View>
            {systemGranted && token && hasPushSessionAuthority(token) && (
              <Pressable accessibilityRole="button" accessibilityLabel={t("notifications.testHere")}
                disabled={disabled || pendingTest} onPress={diagnose} style={{ paddingVertical: 14 }}>
                <Text style={{ color: colors.primary }}>{t("notifications.testHere")}</Text>
              </Pressable>
            )}
            {test && test.generation === generation && test.query === grantQuery && systemGranted && (
              <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>{t(test.label)}</Text>
            )}
          </GlassCard>
        )}
        {/* OTO-02: only while the server has the reminder. With approvals off there is none, whatever this says. */}
        {prefs && typeof prefs.approvalReminders === "boolean" && (
          <GlassCard padding={16}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ color: colors.textPrimary }}>{t("approvals.waiting.reminder")}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{t("approvals.waiting.reminderDesc")}</Text>
              </View>
              <Toggle value={prefs.approvalReminders && prefs.approvals} disabled={disabled || !prefs.approvals}
                accessibilityLabel={t("approvals.waiting.reminder")}
                onValueChange={v => save({ approvalReminders: v })} />
            </View>
          </GlassCard>
        )}
        {prefs && <GlassCard padding={0}>
          {CHANNELS.map((ch, i) => (
            <View
              key={ch.key}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 14,
                paddingVertical: 14,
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
                onValueChange={(v) => save({ [ch.key]: v })}
                disabled={disabled}
                accessibilityLabel={t(ch.labelKey)}
              />
            </View>
          ))}
        </GlassCard>}
        <HomeWidgetRow />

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
