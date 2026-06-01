import { useCallback, useEffect, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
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
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Pill } from "../../components/Pill";
import { MoreRow } from "../../components/MoreRow";

export default function SettingsScreen() {
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);
  const setUser = useAppStore((s) => s.setUser);
  const clearAuth = useAppStore((s) => s.clearAuth);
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

  const trialRatio = me?.trial?.enabled
    ? Math.min(1, me.trial.used / Math.max(1, me.trial.limit))
    : 0;
  const displayName = me?.name ?? user?.name ?? "User";
  const displayEmail = me?.email ?? user?.email ?? "";

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={t("nav.settings")} />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
      >
        {/* Email verification reminder — only when the user hasn't
            confirmed yet. OAuth signups come pre-verified so this
            never renders for them. */}
        {token && me && !me.emailVerifiedAt && (
          <EmailVerifyBanner token={token} email={me.email} />
        )}

        {/* Profile card */}
        <GlassCard
          style={{
            marginBottom: 16,
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
          }}
        >
          <LinearGradient
            colors={[gradients.brand[0], gradients.brand[1], gradients.brand[2]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              width: 64,
              height: 64,
              borderRadius: 18,
              alignItems: "center",
              justifyContent: "center",
              shadowColor: colors.cyanBright,
              shadowOpacity: 0.25,
              shadowRadius: 20,
              shadowOffset: { width: 0, height: 4 },
              elevation: 6,
            }}
          >
            <Text
              style={{
                color: colors.voidDeepest,
                fontSize: 22,
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
              }}
            >
              {initials(displayName)}
            </Text>
          </LinearGradient>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 16,
                fontWeight: "700",
                fontFamily: "SpaceGrotesk_700Bold",
                color: colors.textPrimary,
                letterSpacing: -0.3,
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
            {me?.tenant && (
              <View style={{ flexDirection: "row", gap: 6, marginTop: 8 }}>
                <Pill tone="cyan">{me.tenant.name}</Pill>
                <Pill tone="purple">{me.tenant.plan}</Pill>
              </View>
            )}
          </View>
        </GlassCard>

        {/* Trial */}
        {me?.trial?.enabled && (
          <GlassCard style={{ marginBottom: 16 }}>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                marginBottom: 8,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "600",
                  color: colors.textSecondary,
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                Trial
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  color: colors.textPrimary,
                  fontFamily: "SpaceGrotesk_700Bold",
                  fontWeight: "700",
                }}
              >
                {me.trial.used} / {me.trial.limit} runs
              </Text>
            </View>
            <View
              style={{
                height: 6,
                backgroundColor: "rgba(255,255,255,0.05)",
                borderRadius: 999,
                overflow: "hidden",
              }}
            >
              <LinearGradient
                colors={[gradients.brand[0], gradients.brand[1], gradients.brand[2]]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{
                  width: `${trialRatio * 100}%`,
                  height: "100%",
                  borderRadius: 999,
                }}
              />
            </View>
            <Text
              style={{
                fontSize: 11,
                color: colors.textMuted,
                marginTop: 8,
                fontFamily: "Inter_400Regular",
              }}
            >
              {me.trial.remaining} runs remaining · upgrade anytime
            </Text>
          </GlassCard>
        )}

        {/* Account list */}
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
            subtitle={me?.tenant?.plan ?? "Free"}
            onPress={() => router.push("/settings/plans")}
          />
          <MoreRow
            icon="language"
            tone="cyan"
            title={t("settings.language")}
            subtitle={LOCALE_LABELS[locale]}
            onPress={() => router.push("/settings/language")}
          />
          <MoreRow
            icon="cloud_off"
            tone="purple"
            title={t("settings.offline")}
            subtitle={t("settings.offlineSubtitle")}
            onPress={() => router.push("/settings/offline")}
          />
          <MoreRow
            icon="open_in_new"
            tone="muted"
            title={t("settings.openWeb")}
            subtitle="braavolabs.com"
            onPress={() =>
              openExternalUrl("https://braavolabs.com/dashboard")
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

        <Button
          onPress={handleLogout}
          variant="danger"
          fullWidth
          icon="logout"
          style={{ marginBottom: 12 }}
        >
          {t("auth.signOut")}
        </Button>

        <Text
          style={{
            textAlign: "center",
            fontSize: 11,
            color: colors.textFaint,
            paddingVertical: 8,
            fontFamily: "Inter_400Regular",
          }}
        >
          Braavo Mobile v{Constants.expoConfig?.version ?? "1.0.0"}
        </Text>
      </ScrollView>
    </View>
  );
}
