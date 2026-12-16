import { claimConsentDecision, confirmedConsent, useConsentDecision } from "../../lib/aiConsentDecision";
import { useTheme } from "../../lib/useTheme";
import { Alert, ScrollView, Text, View } from "react-native";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { MeshBackground } from "../../components/MeshBackground";
import { AI_PROVIDERS } from "../../components/AIConsentSheet";
import { api, SessionChangedError } from "../../lib/api";
import { t, formatDate } from "../../lib/i18n";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";


/**
 * Settings → AI Data — Apple 5.1.2(i) ongoing control surface.
 * Shows the named third-party AI providers, the current consent state,
 * and a grant/revoke toggle. Revoking never breaks monitoring; it only
 * re-gates run-triggering surfaces.
 */
export default function AIDataScreen() {
  const { colors } = useTheme();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);
  const setAiConsentAt = useAppStore((s) => s.setAiConsentAt);
  const busy = useConsentDecision(s => s.owner === sessionGeneration);
  const { openPrivacy, isCurrentVisit } = useDisclosureLink(useNavigation());
  const granted = !!aiConsentAt;

  async function setConsent(next: boolean) {
    if (!token || busy) return;
    const session = getAuthSessionSnapshot();
    if (!isCurrentVisit() || session.token !== token || useAppStore.getState().aiConsentAt !== aiConsentAt) return;
    const release = claimConsentDecision(sessionGeneration, next);
    if (!release) return;
    try {
      const res = await api.setAiConsent(token, next);
      // A confirmed withdrawal still gates runs after navigation, but must
      // never overwrite another login or a more recent consent.
      if (!isAuthSessionCurrent(session) || useAppStore.getState().aiConsentAt !== aiConsentAt) return;
      if (next && !isCurrentVisit()) return;
      setAiConsentAt(confirmedConsent(res, next));
      if (next) setConsentSheetVisible(false);
    } catch (err) {
      if (!isCurrentVisit() || !isAuthSessionCurrent(session) || err instanceof SessionChangedError) return;
      Alert.alert(t("common.error"), t("consent.updateFailed"));
    } finally {
      release();
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={t("settings.aiData")} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* Status card */}
        <GlassCard padding={16} style={{ marginBottom: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <Icon
              name={granted ? "verified_user" : "shield"}
              size={18}
              color={granted ? colors.text2 : colors.textMuted}
            />
            <Text
              style={{
                color: colors.textPrimary,
                fontSize: 15,
                fontFamily: "SpaceGrotesk_700Bold",
              }}
            >
              {granted ? t("consent.statusGranted") : t("consent.statusNotGranted")}
            </Text>
          </View>
          {granted && aiConsentAt ? (
            <Text style={{ color: colors.textMuted, fontSize: 12, marginBottom: 12 }}>
              {formatDate(aiConsentAt)}
            </Text>
          ) : null}
          <Text style={{ color: colors.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 14 }}>
            {t("consent.body")}
          </Text>
          {granted ? (
            <Button variant="ghost" onPress={() => setConsent(false)} loading={busy} fullWidth>
              {t("consent.revoke")}
            </Button>
          ) : (
            <Button onPress={() => setConsent(true)} loading={busy} fullWidth>
              {t("consent.grant")}
            </Button>
          )}
        </GlassCard>

        {/* Providers card */}
        <GlassCard padding={16} style={{ marginBottom: 14 }}>
          <Text style={{ color: colors.primary, fontSize: 11, letterSpacing: 0, marginBottom: 8 }}>
            {t("consent.providersLabel").toUpperCase()}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>{AI_PROVIDERS}</Text>
          <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: 10 }}>
            {t("consent.selfHostedNote")}
          </Text>
        </GlassCard>

        {/* Privacy link */}
        <Button
          variant="ghost"
          fullWidth
          onPress={openPrivacy}
        >
          {t("consent.privacyLink")}
        </Button>
      </ScrollView>
    </View>
  );
}
