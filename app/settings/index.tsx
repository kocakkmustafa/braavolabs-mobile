import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useFocusEffect, useNavigation, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { TrustedDevices } from "../../components/TrustedDevices";
import { EmailVerifyBanner } from "../../components/EmailVerifyBanner";
import { api, ApiError, isCanonicalPaidPlan, type UserMe } from "../../lib/api";
import { useTheme } from "../../lib/useTheme";
import { useAppearanceStore } from "../../lib/appearanceStore";
import { initials } from "../../lib/format";
import { useT, useLocale } from "../../lib/i18n";
import { revokePushTokenThenLogout } from "../../lib/notifications";
import { emergencyStopFlow } from "../../lib/emergencyStop";
import { MEMBER_PROVIDER_KEYS } from "../../lib/memberProviderKeys";
import { telegramChannelEnabled } from "../../lib/telegramChannel";
import { telegramCopy } from "../../lib/telegramCopy";
import { phoneKeyEnabled } from "../../components/PhoneInstallation";
import { phoneProofEnabled } from "../../lib/callerStatement";
import { phoneProofText } from "../../lib/phoneProofCopy";
import { externalAutomationEnabled } from "../../lib/externalAutomation";
import { externalCopy } from "../../lib/externalAutomationCopy";
import { scopeStopEnabled } from "../../lib/scopeStop";
import { ScopeStopSection } from "../../components/ScopeStopSection";

const LOCALE_LABELS: Record<string, string> = {
  en: "English",
  tr: "Türkçe",
  "es-419": "Español (Latinoamérica)",
  "pt-BR": "Português (Brasil)",
  ja: "日本語",
  de: "Deutsch",
  fr: "Français",
  ar: "العربية",
};
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { DrawerHost } from "../../components/DrawerHost";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { MoreRow } from "../../components/MoreRow";

// ─── Screen ──────────────────────────────────────────────────────────────────
export default function SettingsScreen() {
  const { colors, gradients } = useTheme();
  const appearance = useAppearanceStore((s) => s.preference);
  const setAppearance = useAppearanceStore((s) => s.setPreference);
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const user = useAppStore((s) => s.user);
  const setUser = useAppStore((s) => s.setUser);
  const clearAuth = useAppStore((s) => s.clearAuth);
  const approvalsOnPhone = useAppStore((s) => s.approvalsOnPhone);
  const setApprovalsOnPhone = useAppStore((s) => s.setApprovalsOnPhone);
  const reduceMotionPref = useAppStore((s) => s.reduceMotionPref);
  const appearanceSaveFailed = useAppearanceStore(state => state.persistenceFailed);
  const setReduceMotionPref = useAppStore((s) => s.setReduceMotionPref);
  const crashReports = useAppStore((s) => !!s.user?.id && s.crashReportsBy === s.user.id);
  const setCrashReports = useAppStore((s) => s.setCrashReports);
  const t = useT();
  const locale = useLocale();

  const [loadedMe, setMe] = useState<UserMe | null>(null);
  const { openWithRetry } = useDisclosureLink(useNavigation());
  const meGeneration = useRef(sessionGeneration);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Hide the previous owner's cached profile during the very first render
  // after a boundary, before the effect has cleared/reloaded local state.
  const me = meGeneration.current === sessionGeneration ? loadedMe : null;

  const load = useCallback(async () => {
    if (!token) return;
    const session = getAuthSessionSnapshot();
    if (!mounted.current || session.token !== token) return;
    try {
      const u = await api.me(token);
      if (!mounted.current || !isAuthSessionCurrent(session)) return;
      meGeneration.current = session.generation;
      setMe(u);
      setUser({ id: u.id, email: u.email, name: u.name });
    } catch {
      // ignore
    }
  }, [token, setUser]);

  useEffect(() => {
    setMe(null);
    void load();
  }, [load, sessionGeneration]);

  // The Plans screen is pushed on top of this one: a purchase made there must
  // show here on return. The mount effect already did the first read, so only
  // later focuses reload (the old profile stays visible until the new one lands).
  const focusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focusedOnce.current) void load();
    focusedOnce.current = true;
  }, [load]));

  const handleLogout = () => {
    const session = getAuthSessionSnapshot();
    if (!mounted.current || session.token !== token) return;
    Alert.alert(
      t("logout.title"),
      t("logout.body"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("auth.signOut"),
          style: "destructive",
          onPress: async () => {
            if (!mounted.current || !isAuthSessionCurrent(session)) return;
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            // Remote cleanup is ordered DELETE-with-retry then /auth/logout,
            // but intentionally stays asynchronous: a flaky network must not
            // trap the user in an authenticated local session.
            if (token) {
              void revokePushTokenThenLogout(token);
            }
            clearAuth();
            router.replace("/(auth)/login");
          },
        },
      ],
    );
  };

  const [stopBusy, setStopBusy] = useState(false);
  const [stopNote, setStopNote] = useState<string | null>(null);
  // A ref, not state: two taps in the same frame must not start two passes.
  const stopLock = useRef(false);
  const confirmStop = () =>
    new Promise<boolean>((resolve) => {
      Alert.alert(t("settings.emergencyConfirmTitle"), t("settings.emergencyConfirmBody"), [
        { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: t("settings.emergencyStop"), style: "destructive", onPress: () => resolve(true) },
      ], { cancelable: true, onDismiss: () => resolve(false) });
    });
  const confirmEmergencyStop = async () => {
    const session = getAuthSessionSnapshot();
    if (!token || session.token !== token || stopLock.current) return;
    stopLock.current = true;
    try {
      const flow = await emergencyStopFlow(async () => {
        const yes = await confirmStop();
        if (yes && mounted.current) {
          setStopBusy(true);
          setStopNote(null);
        }
        return yes;
      }, {
        listPage: (bucket, cursor) => api.inboxRuns(token, bucket, cursor),
        stopRun: (id) => api.stopRun(token, id),
        isAlreadyDone: (e) => e instanceof ApiError && (e.status === 404 || e.status === 409),
      });
      if (flow.cancelled || !mounted.current || !isAuthSessionCurrent(session)) return;
      const { result, outcome } = flow;
      Haptics.notificationAsync(outcome.clean ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
      setStopNote(
        outcome.kind === "remaining"
          ? t("settings.emergencyRemaining", { count: result.remaining })
          : outcome.kind === "truncated"
            ? t("settings.emergencyTruncated")
            : outcome.kind === "none"
              ? t("settings.emergencyNone")
              : outcome.kind === "partial"
                ? t("settings.emergencyPartial", { stopped: result.stopped, failed: result.failed })
                : t("settings.emergencyDone", { count: result.stopped + result.alreadyDone }),
      );
    } catch {
      if (mounted.current) setStopNote(t("settings.emergencyFailed"));
    } finally {
      stopLock.current = false;
      if (mounted.current) setStopBusy(false);
    }
  };

  const displayName = me?.name ?? user?.name ?? t("settings.userFallback");
  const displayEmail = me?.email ?? user?.email ?? "";
  // Fail-closed: only INDIVIDUAL/TEAM are shown as a plan. "No active plan" is
  // said only for a loaded profile whose plan is exactly FREE. Manual-review,
  // legacy paid tiers, unknown values and a profile that has not loaded stay
  // "unavailable": they may still be paying customers.
  const planName = isCanonicalPaidPlan(me?.tenant?.plan)
    ? me.tenant.plan
    : me?.tenant?.plan === "FREE"
      ? t("settings.planNone")
      : t("settings.planUnavailable");

  return (
    <DrawerHost side="right">
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <MeshBackground />
        <BackHeader title={t("nav.settings")} />

        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
        <ScrollView
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        >
          {/* Email verification reminder — only when the user hasn't
              confirmed yet. OAuth signups come pre-verified so this
              never renders for them. */}
          {token && me && !me.emailVerifiedAt && (
            <EmailVerifyBanner token={token} email={me.email} />
          )}

          {/* ── Emergency stop (M8): always first, uses the existing per-run stop ── */}
          <Pressable
            cssInterop={false}
            onPress={() => void confirmEmergencyStop()}
            disabled={stopBusy || !token}
            accessibilityRole="button"
            accessibilityLabel={`${t("settings.emergencyStop")}. ${t("settings.emergencyStopBody")}`}
            accessibilityState={{ disabled: stopBusy || !token, busy: stopBusy }}
            style={({ pressed }) => ({
              minHeight: 56,
              borderRadius: 14,
              backgroundColor: colors.surface,
              paddingHorizontal: 16,
              paddingVertical: 12,
              marginBottom: stopNote ? 6 : 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              opacity: stopBusy ? 0.6 : pressed ? 0.8 : 1,
            })}
          >
            <Text accessible={false} style={{ fontSize: 16, color: colors.dotError }}>■</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 15.5, color: colors.errorTone }}>
                {t("settings.emergencyStop")}
              </Text>
              <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.text3, marginTop: 2 }}>
                {t("settings.emergencyStopBody")}
              </Text>
            </View>
          </Pressable>
          {stopNote ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{ fontFamily: "Inter_400Regular", fontSize: 15, lineHeight: 21, color: colors.text2, marginBottom: 12, paddingHorizontal: 4 }}
            >
              {stopNote}
            </Text>
          ) : null}

          {/* ONY-05: the server's Stop, which stays until it is released */}
          {token && scopeStopEnabled() ? <ScopeStopSection key={sessionGeneration} token={token} /> : null}

          {/* ── Profile card ─────────────────────────────────────────── */}
          <GlassCard
            style={{
              marginBottom: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 13,
            }}
          >
            {/* Avatar bubble — arc gradient */}
            <LinearGradient
              colors={[gradients.brand[0], gradients.brand[1], gradients.brand[2]]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                shadowColor: colors.text2,
                shadowOpacity: 0,
                shadowRadius: 16,
                shadowOffset: { width: 0, height: 4 },
                elevation: 0,
              }}
            >
              <Text
                style={{
                  color: colors.onPrimary,
                  fontSize: 17,
                  fontFamily: "SpaceGrotesk_700Bold",
                  fontWeight: "700",
                  letterSpacing: -0.3,
                }}
              >
                {initials(displayName)}
              </Text>
            </LinearGradient>

            {/* Name + email */}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 15,
                  fontWeight: "500",
                  fontFamily: "Inter_600SemiBold",
                  color: colors.textPrimary,
                }}
              >
                {displayName}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  color: colors.textMuted,
                  marginTop: 2,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {displayEmail}
              </Text>
            </View>
          </GlassCard>

          {/* ── Plan card ────────────────────────────────────────────── */}
          <GlassCard style={{ marginBottom: 12 }}>
            <Text
              style={{
                textAlign: Platform.OS === "web" ? undefined : "left",
                fontSize: 11,
                fontWeight: "600",
                fontFamily: "Inter_600SemiBold",
                color: colors.textFaint,
                textTransform: "uppercase",
                letterSpacing: 0.8,
                marginBottom: 4,
              }}
            >
              {t("settings.plan")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text
                style={{
                  textAlign: Platform.OS === "web" ? undefined : "left",
                  fontSize: 20,
                  fontWeight: "600",
                  fontFamily: "SpaceGrotesk_700Bold",
                  color: colors.textPrimary,
                  textTransform: "uppercase",
                  letterSpacing: -0.5,
                }}
              >
                {planName}
              </Text>
            </View>
          </GlassCard>

          <GlassCard style={{ marginBottom: 12 }}>
            <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary, marginBottom: 10 }}>
              {t("settings.appearance")}
            </Text>
            {appearanceSaveFailed && <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 8 }}>{t("settings.appearanceSaveFailed")}</Text>}
            <View accessibilityRole="radiogroup" style={{ gap: 4 }}>
              {(["system", "light", "dark"] as const).map((choice) => (
                <Pressable cssInterop={false} key={choice}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: appearance === choice }}
                  accessibilityLabel={t(`settings.appearance.${choice}`)}
                  onPress={() => { void setAppearance(choice); }}
                  style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 10,
                    flexDirection: "row", alignItems: "center", gap: 12,
                    backgroundColor: appearance === choice ? colors.selected : "transparent", opacity: pressed ? 0.7 : 1 })}>
                  <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", flex: 1, color: colors.textPrimary, fontFamily: "Inter_400Regular", fontSize: 14 }}>
                    {t(`settings.appearance.${choice}`)}
                  </Text>
                  {appearance === choice && <Icon name="check" size={18} color={colors.primary} />}
                </Pressable>
              ))}
            </View>
          </GlassCard>

          {token && <TrustedDevices generation={sessionGeneration} />}

          {/* Account access remains separate from trusted device enrollment. */}
          <GlassCard padding={0} style={{ marginBottom: 20 }}>
            <View style={{ paddingHorizontal: 14, paddingVertical: 14, gap: 2, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant }}>
              <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                {t("settings.compPairTitle")}
              </Text>
              <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 11, color: colors.textMuted, fontFamily: "Inter_400Regular" }}>
                {t("settings.compPairSub")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 56, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant }}>
              <View style={{ flex: 1 }}>
                <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                  {t("settings.compApprovalsTitle")}
                </Text>
                <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 11, color: colors.textMuted, marginTop: 2, fontFamily: "Inter_400Regular" }}>
                  {t("settings.compApprovalsSub")}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t("settings.compApprovalsTitle")}
                value={approvalsOnPhone}
                onValueChange={setApprovalsOnPhone}
                trackColor={{ false: colors.outlineVariant, true: colors.text2 }}
                thumbColor="#ffffff"
              />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 56, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant }}>
              <View style={{ flex: 1 }}>
                <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                  {t("settings.compMotionTitle")}
                </Text>
                <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 11, color: colors.textMuted, marginTop: 2, fontFamily: "Inter_400Regular" }}>
                  {t("settings.compMotionSub")}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t("settings.compMotionTitle")}
                value={reduceMotionPref}
                onValueChange={setReduceMotionPref}
                trackColor={{ false: colors.outlineVariant, true: colors.text2 }}
                thumbColor="#ffffff"
              />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 10, minHeight: 56, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant }}>
              <View style={{ flex: 1 }}>
                <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                  {t("settings.crashReportsTitle")}
                </Text>
                <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 11, color: colors.textMuted, marginTop: 2, fontFamily: "Inter_400Regular" }}>
                  {t("settings.crashReportsSub")}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t("settings.crashReportsTitle")}
                value={crashReports}
                onValueChange={setCrashReports}
                trackColor={{ false: colors.outlineVariant, true: colors.text2 }}
                thumbColor="#ffffff"
              />
            </View>
            <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 2 }}>
              <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 11, color: colors.textMuted, fontFamily: "Inter_400Regular" }}>
                {t("settings.compRedactSub")}
              </Text>
              <Text style={{ textAlign: Platform.OS === "web" ? undefined : "left", fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular", marginTop: 4 }}>
                {t("settings.compManagedNote")}
              </Text>
            </View>
          </GlassCard>

          {/* ── Offline / on-device list link ────────────────────────── */}
          <GlassCard padding={0} style={{ marginBottom: 20 }}>
            <Pressable
              cssInterop={false}
              onPress={() => {
                Haptics.selectionAsync();
                router.push("/settings/offline");
              }}
              accessibilityRole="button"
              accessibilityLabel={`${t("settings.offline")}, ${t("settings.offlineSubtitle")}`}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 14,
                  minHeight: 52,
                }}
              >
                {/* Shield icon tinted with arc-bright */}
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: colors.selected,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="shield" size={18} color={colors.text2} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      textAlign: Platform.OS === "web" ? undefined : "left",
                      fontSize: 14,
                      fontWeight: "600",
                      fontFamily: "Inter_600SemiBold",
                      color: colors.textPrimary,
                    }}
                  >
                    {t("settings.offline")}
                  </Text>
                  <Text
                    style={{
                      textAlign: Platform.OS === "web" ? undefined : "left",
                      fontSize: 11,
                      color: colors.textMuted,
                      marginTop: 2,
                      fontFamily: "Inter_400Regular",
                    }}
                  >
                    {t("settings.offlineSubtitle")}
                  </Text>
                </View>
                <Icon name="chevron_right" size={20} color={colors.textFaint} />
              </View>
            </Pressable>
          </GlassCard>

          {/* ── More rows (notifications, plan, language, web, help, delete) */}
          <GlassCard padding={0} style={{ marginBottom: 20 }}>
            <MoreRow
              icon="notifications"
              tone="cyan"
              title={t("settings.notifications")}
              subtitle={t("settings.pushEmail")}
              onPress={() => router.push("/settings/notifications")}
            />
            <MoreRow
              icon="credit_card"
              tone="purple"
              title={t("settings.plan")}
              subtitle={planName}
              onPress={() => router.push("/settings/plans")}
            />
            <MoreRow
              icon="shield"
              tone="cyan"
              title={t("settings.aiData")}
              subtitle={t("settings.aiDataSubtitle")}
              onPress={() => router.push("/settings/ai-data")}
            />
            {MEMBER_PROVIDER_KEYS && (
              <MoreRow
                icon="vpn_key"
                tone="cyan"
                title={t("providerKeys.title")}
                subtitle={t("providerKeys.subtitle")}
                onPress={() => router.push("/settings/provider-keys")}
              />
            )}
            {telegramChannelEnabled() && (
              <MoreRow
                icon="chat"
                tone="cyan"
                title={telegramCopy("title")}
                subtitle={telegramCopy("subtitle")}
                onPress={() => router.push("/settings/telegram")}
              />
            )}
            {phoneKeyEnabled() && (
              <MoreRow
                icon="vpn_key"
                tone="cyan"
                title={phoneProofText(phoneProofEnabled() ? "title" : "phones")}
                subtitle={phoneProofText(phoneProofEnabled() ? "subtitle" : "phonesNote")}
                onPress={() => router.push("/settings/models-per-app")}
              />
            )}
            {externalAutomationEnabled() && (
              <MoreRow
                icon="sync"
                tone="cyan"
                title={externalCopy("title")}
                subtitle={externalCopy("subtitle")}
                onPress={() => router.push("/settings/automations")}
              />
            )}
            <MoreRow
              icon="language"
              tone="cyan"
              title={t("settings.language")}
              subtitle={LOCALE_LABELS[locale]}
              onPress={() => router.push("/settings/language")}
            />
            <MoreRow
              icon="open_in_new"
              tone="muted"
              title={t("settings.openWeb")}
              subtitle="app.braavolabs.com"
              subtitleLtr
              onPress={() =>
                openWithRetry("settings.openWeb", () => openExternalUrl("https://app.braavolabs.com/dashboard"))
              }
            />
            <MoreRow
              icon="help"
              tone="muted"
              title={t("settings.helpSupport")}
              subtitle="support@yulalab.com"
              subtitleLtr
              onPress={() =>
                openWithRetry("settings.helpSupport", async () => {
                  await Linking.openURL("mailto:support@yulalab.com");
                  return true;
                }, "support@yulalab.com")
              }
            />
            <MoreRow
              icon="feedback"
              tone="muted"
              title={t("settings.feedback")}
              subtitle={t("settings.feedbackHint")}
              onPress={() =>
                openWithRetry("settings.feedback", async () => {
                  // Which app it is about, nothing of the person or the account.
                  const subject = `Braavolabs ${Constants.expoConfig?.version ?? ""} ${Platform.OS}: ${t("settings.feedback")}`;
                  await Linking.openURL(`mailto:support@yulalab.com?subject=${encodeURIComponent(subject)}`);
                  return true;
                }, "support@yulalab.com")
              }
            />
            <MoreRow
              icon="description"
              tone="muted"
              title={t("settings.fontLicenses")}
              onPress={() => router.push("/settings/font-licenses")}
            />
            {Platform.OS !== "web" && (
              <MoreRow
                icon="download"
                tone="cyan"
                title={t("export.title")}
                subtitle="JSON"
                onPress={() => router.push("/settings/export-data")}
              />
            )}
            <MoreRow
              icon="delete_forever"
              tone="muted"
              title={t("settings.deleteAccount")}
              subtitle={t("settings.eraseSubtitle")}
              isLast
              onPress={() => router.push("/settings/delete-account")}
            />
          </GlassCard>

          <Text style={{ marginBottom: 16, fontSize: 12, lineHeight: 18, color: colors.textSecondary, fontFamily: "Inter_400Regular", textAlign: "center" }}>
            {t("auth.adultsOnly")}
          </Text>

          {/* ── Sign out — ghost full-width ──────────────────────────── */}
          <Button
            onPress={handleLogout}
            variant="ghost"
            fullWidth
            icon="logout"
            style={{ marginBottom: 16 }}
          >
            {t("auth.signOut")}
          </Button>

          {/* Version stamp */}
          <Text
            style={{
              textAlign: "center",
              fontSize: 11,
              color: colors.textFaint,
              paddingVertical: 4,
              fontFamily: "Inter_400Regular",
            }}
          >
            {t("settings.versionStamp", {
              version: Constants.expoConfig?.version ?? "1.0.0",
            })}
          </Text>
        </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </DrawerHost>
  );
}
