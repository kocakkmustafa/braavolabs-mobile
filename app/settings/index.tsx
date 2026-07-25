import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import Constants from "expo-constants";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { EmailVerifyBanner } from "../../components/EmailVerifyBanner";
import { api, type UserMe } from "../../lib/api";
import { colors, gradients } from "../../lib/theme";
import { initials } from "../../lib/format";
import { useT, useLocale } from "../../lib/i18n";

const LOCALE_LABELS: Record<string, string> = {
  en: "English",
  tr: "Türkçe",
  es: "Español",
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
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);
  const setUser = useAppStore((s) => s.setUser);
  const clearAuth = useAppStore((s) => s.clearAuth);
  const approvalsOnPhone = useAppStore((s) => s.approvalsOnPhone);
  const setApprovalsOnPhone = useAppStore((s) => s.setApprovalsOnPhone);
  const reduceMotionPref = useAppStore((s) => s.reduceMotionPref);
  const setReduceMotionPref = useAppStore((s) => s.setReduceMotionPref);
  const t = useT();
  const locale = useLocale();

  const [me, setMe] = useState<UserMe | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const u = await api.me(token);
      setMe(u);
      setUser({ id: u.id, email: u.email, name: u.name });
    } catch {
      // ignore
    }
  }, [token, setUser]);

  useEffect(() => {
    load();
  }, [load]);

  const handleLogout = () => {
    Alert.alert(
      t("logout.title"),
      t("logout.body"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("auth.signOut"),
          style: "destructive",
          onPress: async () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            // Fire-and-forget the server-side revocation: a missing /auth/logout
            // (e.g. flaky network) must NOT trap the user in the app, and the
            // local auth wipe below makes the device unusable to a thief
            // regardless. The server-side call is what prevents a previously
            // exfiltrated refresh token from minting new sessions, so it's
            // best-effort but always attempted.
            if (token) {
              api.logout(token).catch(() => {
                /* server-side revoke best-effort; local clearAuth still runs */
              });
            }
            clearAuth();
            router.replace("/(auth)/login");
          },
        },
      ],
    );
  };

  const displayName = me?.name ?? user?.name ?? t("settings.userFallback");
  const displayEmail = me?.email ?? user?.email ?? "";
  const planName = me?.tenant?.plan ?? t("settings.planFree");

  return (
    <DrawerHost side="right">
      <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
        <MeshBackground />
        <BackHeader title={t("nav.settings")} />

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        >
          {/* Email verification reminder — only when the user hasn't
              confirmed yet. OAuth signups come pre-verified so this
              never renders for them. */}
          {token && me && !me.emailVerifiedAt && (
            <EmailVerifyBanner token={token} email={me.email} />
          )}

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
                shadowColor: colors.cobaltGlow,
                shadowOpacity: 0.30,
                shadowRadius: 16,
                shadowOffset: { width: 0, height: 4 },
                elevation: 6,
              }}
            >
              <Text
                style={{
                  color: "#fff",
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
              {/* Honest plan detail — derived from /users/me, never hardcoded.
                  Free-trial users see their remaining trial runs; paid plans
                  just show the plan name above. */}
              {me?.trial?.enabled && (
                <Text
                  style={{
                    fontSize: 12,
                    color: colors.textMuted,
                    fontFamily: "Inter_400Regular",
                    marginLeft: "auto",
                  }}
                >
                  {t("settings.trialRunsLeft", { n: me.trial.remaining })}
                </Text>
              )}
            </View>
          </GlassCard>

          {/* ── Companion (v2) — device prefs for the phone-as-companion.
              Honest rows only: pairing IS the account (no QR ceremony to
              configure), redaction is a server guarantee we state, and the
              two switches drive real behavior (approval buttons + motion). */}
          <GlassCard padding={0} style={{ marginBottom: 20 }}>
            <View style={{ paddingHorizontal: 14, paddingVertical: 14, gap: 2, borderBottomWidth: 1, borderBottomColor: "rgba(58,65,80,0.35)" }}>
              <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                {t("settings.compPairTitle")}
              </Text>
              <Text style={{ fontSize: 11, color: colors.textMuted, fontFamily: "Inter_400Regular" }}>
                {t("settings.compPairSub")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 56, borderBottomWidth: 1, borderBottomColor: "rgba(58,65,80,0.35)" }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                  {t("settings.compApprovalsTitle")}
                </Text>
                <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 2, fontFamily: "Inter_400Regular" }}>
                  {t("settings.compApprovalsSub")}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t("settings.compApprovalsTitle")}
                value={approvalsOnPhone}
                onValueChange={setApprovalsOnPhone}
                trackColor={{ false: "#232a3a", true: colors.cyanBright }}
                thumbColor="#ffffff"
              />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 56, borderBottomWidth: 1, borderBottomColor: "rgba(58,65,80,0.35)" }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}>
                  {t("settings.compMotionTitle")}
                </Text>
                <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 2, fontFamily: "Inter_400Regular" }}>
                  {t("settings.compMotionSub")}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t("settings.compMotionTitle")}
                value={reduceMotionPref}
                onValueChange={setReduceMotionPref}
                trackColor={{ false: "#232a3a", true: colors.cyanBright }}
                thumbColor="#ffffff"
              />
            </View>
            <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 2 }}>
              <Text style={{ fontSize: 11, color: colors.textMuted, fontFamily: "Inter_400Regular" }}>
                {t("settings.compRedactSub")}
              </Text>
              <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular", marginTop: 4 }}>
                {t("settings.compManagedNote")}
              </Text>
            </View>
          </GlassCard>

          {/* ── Offline / on-device list link ────────────────────────── */}
          <GlassCard padding={0} style={{ marginBottom: 20 }}>
            <Pressable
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
                    backgroundColor: "rgba(59,130,246,0.10)",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="shield" size={18} color={colors.cyanBright} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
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
              subtitle="braavolabs.com"
              onPress={() =>
                openExternalUrl("https://braavolabs.com/login")
              }
            />
            <MoreRow
              icon="help"
              tone="muted"
              title={t("settings.helpSupport")}
              subtitle="braavolabs.com"
              onPress={() => openExternalUrl("https://braavolabs.com")}
            />
            <MoreRow
              icon="delete_forever"
              tone="muted"
              title={t("settings.deleteAccount")}
              subtitle={t("settings.eraseSubtitle")}
              isLast
              onPress={() => router.push("/settings/delete-account")}
            />
          </GlassCard>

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
      </View>
    </DrawerHost>
  );
}
