import { claimConsentDecision, confirmedConsent, useConsentDecision } from "../lib/aiConsentDecision";
import { useDisclosureLink } from "../lib/useDisclosureLink";
import { useReducedMotion } from "../lib/useReducedMotion";
import { Modal, ScrollView, Text, View } from "react-native";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { Icon } from "./Icon";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { useEffect, useRef, useState } from "react";

/**
 * Apple 5.1.2(i) — third-party AI data-sharing consent.
 *
 * Names the actual providers that can receive workspace data when a run
 * executes, asks for explicit opt-in BEFORE any run is triggered from
 * this device, and stays revocable from Settings → AI Data. Declining
 * never bricks the app: monitoring, approvals and push keep working;
 * only run-triggering surfaces re-prompt.
 */

// Named cloud providers that can receive data when the workspace's BYOK config
// (or the free-tier Groq trial pool) routes a run. Ollama / LM Studio / custom
// URLs may be self-hosted or remote; the localized disclosure says so below.
export const AI_PROVIDERS =
  "Anthropic, OpenAI, Google, Mistral, Groq, OpenRouter, DeepSeek, Kimi (Moonshot), Qwen (Alibaba), Cerebras, Zhipu (Z.ai)";

export function AIConsentSheet() {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const t = useT();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const visible = useAppStore((s) => s.consentSheetVisible);
  const setVisible = useAppStore((s) => s.setConsentSheetVisible);
  const setAiConsentAt = useAppStore((s) => s.setAiConsentAt);
  const busy = useConsentDecision(s => s.owner === sessionGeneration);
  const [failed, setFailed] = useState(false);
  const { openPrivacy } = useDisclosureLink();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [visit, setVisit] = useState(0);
  const latestVisit = useRef(0);
  useEffect(() => useAppStore.subscribe((state, previous) => {
    if (previous.consentSheetVisible && !state.consentSheetVisible) {
      setVisit(++latestVisit.current);
      setFailed(false);
    }
  }), []);
  useEffect(() => { setFailed(false); }, [sessionGeneration]);
  const current = () => mounted.current && visible && visit === latestVisit.current &&
    useAppStore.getState().consentSheetVisible && getAuthSessionSnapshot().generation === sessionGeneration;
  const dismiss = () => {
    if (current() && useConsentDecision.getState().owner !== sessionGeneration) setVisible(false);
  };

  async function grant() {
    if (!token || busy || !current()) return;
    const session = getAuthSessionSnapshot();
    if (!mounted.current || session.token !== token) return;
    const release = claimConsentDecision(sessionGeneration, true);
    if (!release) return;
    setFailed(false);
    try {
      const res = await api.setAiConsent(token, true);
      if (!mounted.current || !isAuthSessionCurrent(session)) return;
      setAiConsentAt(confirmedConsent(res, true));
      setVisible(false);
    } catch {
      // Preserve the sheet and expose a localized error for retry.
      if (mounted.current && isAuthSessionCurrent(session)) setFailed(true);
    } finally {
      release();
    }
  }

  return (
    <Modal visible={visible} transparent animationType={reduced ? "none" : "slide"} onRequestClose={dismiss}>
      <View style={{ flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" }}>
        <GlassCard accessibilityViewIsModal style={{ borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, maxHeight: "86%" }}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <Icon name="shield" size={20} color={colors.primary} />
              <Text
                style={{
                  color: colors.textPrimary,
                  fontSize: 18,
                  fontFamily: "Inter_700Bold",
                }}
              >
                {t("consent.title")}
              </Text>
            </View>

            <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 21, marginBottom: 12 }}>
              {t("consent.body")}
            </Text>

            <View
              style={{
                borderRadius: 14,
                backgroundColor: colors.selected,
                padding: 14,
                marginBottom: 12,
              }}
            >
              <Text style={{ color: colors.primary, fontSize: 11, letterSpacing: 1.2, marginBottom: 6 }}>
                {t("consent.providersLabel").toUpperCase()}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>{AI_PROVIDERS}</Text>
              <Text style={{ color: colors.textFaint, fontSize: 12, lineHeight: 18, marginTop: 8 }}>
                {t("consent.selfHostedNote")}
              </Text>
            </View>

            <Text style={{ color: colors.textFaint, fontSize: 12, lineHeight: 18, marginBottom: 18 }}>
              {t("consent.revocable")}
            </Text>

            <Button variant="ghost" fullWidth onPress={openPrivacy}>
              {t("consent.privacyLink")}
            </Button>
            <View style={{ height: 10 }} />
            {failed && <Text accessibilityRole="alert" style={{ color: colors.danger, marginBottom: 12 }}>{t("common.serverError")}</Text>}
            <Button onPress={grant} loading={busy} fullWidth>
              {t("consent.grant")}
            </Button>
            <View style={{ height: 10 }} />
            <Button variant="ghost" onPress={dismiss} disabled={busy} fullWidth>
              {t("consent.notNow")}
            </Button>
            <View style={{ height: 14 }} />
          </ScrollView>
        </GlassCard>
      </View>
    </Modal>
  );
}
