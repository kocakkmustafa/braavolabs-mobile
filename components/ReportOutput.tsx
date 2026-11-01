import { useReducedMotion } from "../lib/useReducedMotion";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { Icon } from "./Icon";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";

/**
 * "Report output" affordance for AI-generated content (Apple 1.2 /
 * Google Play AI-GC). Renders as a quiet ghost row; opens a small modal
 * with reason chips + optional note, POSTs to /users/me/report-content
 * and acknowledges. target examples: "run:<id>", "draft:<id>".
 */
const REASON_KEYS = ["harmful", "inaccurate", "spam", "other"] as const;

export function ReportOutputRow({ target }: { target: string }) {
  const generation = useAppStore(s => s.sessionGeneration);
  const userId = useAppStore(s => s.user?.id ?? null);
  const tenantId = useAppStore(s => s.tenantId);
  const hydrated = useAppStore(s => s.hydrated);
  const token = useAppStore(s => s.token);
  const scope = JSON.stringify([generation, userId, tenantId, target]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  if (!hydrated || !token || !userId || !tenantId) return null;
  return <ReportOutputBody key={scope} target={target} scope={scope} currentScope={currentScope} />;
}

export function ReportOutputBody({ target, scope, currentScope }: { target: string; scope: string; currentScope: { current: string } }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const t = useT();
  const token = useAppStore((s) => s.token);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASON_KEYS)[number]>("harmful");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = () => {
    const owner = getAuthSessionSnapshot();
    return mounted.current && currentScope.current === scope &&
      JSON.stringify([owner.generation, owner.userId, owner.tenantId, target]) === scope;
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(closeTimer.current); };
  }, []);

  async function submit() {
    if (!token || busy || inFlight.current || !current()) return;
    const owner = getAuthSessionSnapshot();
    if (owner.token !== token) return;
    const valid = () => current() && isAuthSessionCurrent(owner);
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const response = await api.reportContent(token, {
        target,
        reason,
        details: note.trim() || undefined,
      });
      if (!valid()) return;
      if (response.acknowledged !== true) throw new Error("Report not acknowledged");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setDone(true);
      closeTimer.current = setTimeout(() => {
        if (!valid()) return;
        setOpen(false);
        setDone(false);
        setNote("");
      }, 1400);
    } catch {
      if (valid()) setFailed(true);
    } finally {
      inFlight.current = false;
      if (valid()) setBusy(false);
    }
  }

  return (
    <>
      <Pressable
        onPress={() => { if (current()) setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={t("report.title")}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          alignSelf: "center",
          paddingVertical: 10,
          paddingHorizontal: 16,
          marginTop: 18,
          opacity: 0.7,
        }}
      >
        <Icon name="flag" size={14} color={colors.steelMid} />
        <Text style={{ color: colors.steelMid, fontSize: 12 }}>{t("report.title")}</Text>
      </Pressable>

      <Modal visible={open} transparent animationType={reduced ? "none" : "fade"} onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{
            flex: 1,
            backgroundColor: colors.overlay,
            justifyContent: "center",
            padding: 20,
          }}
        >
          <GlassCard accessibilityViewIsModal style={{ borderRadius: 20, padding: 20, maxHeight: "90%" }}>
            <ScrollView keyboardShouldPersistTaps="handled">
            {done ? (
              <View style={{ alignItems: "center", paddingVertical: 18, gap: 10 }}>
                <Icon name="check_circle" size={28} color={colors.cobaltGlow} />
                <Text style={{ color: colors.textPrimary, fontSize: 15 }}>{t("report.thanks")}</Text>
              </View>
            ) : (
              <>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 }}>
                  <Icon name="flag" size={16} color={colors.textPrimary} />
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 16,
                      fontFamily: "Inter_700Bold",
                    }}
                  >
                    {t("report.title")}
                  </Text>
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: 14 }}>
                  {t("report.body")}
                </Text>

                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                  {REASON_KEYS.map((k) => {
                    const active = reason === k;
                    return (
                      <Pressable
                        key={k}
                        onPress={() => setReason(k)}
                        accessibilityRole="radio"
                        accessibilityLabel={t(`report.reason.${k}`)}
                        accessibilityState={{ checked: active }}
                        style={{
                          minHeight: 48,
                          justifyContent: "center",
                          paddingVertical: 7,
                          paddingHorizontal: 14,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? colors.cobaltGlow : colors.steelShadow,
                          backgroundColor: active ? colors.selected : "transparent",
                        }}
                      >
                        <Text style={{ color: active ? colors.primary : colors.textSecondary, fontSize: 12.5 }}>
                          {t(`report.reason.${k}`)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <TextInput
                  value={note}
                  onChangeText={setNote}
                  placeholder={t("report.placeholder")}
                  accessibilityLabel={t("report.placeholder")}
                  placeholderTextColor={colors.steelMid}
                  multiline
                  style={{
                    minHeight: 70,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.steelShadow,
                    color: colors.textPrimary,
                    padding: 12,
                    fontSize: 13,
                    textAlignVertical: "top",
                    marginBottom: 14,
                  }}
                />

                {failed && (
                  <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 12, marginBottom: 10 }}>
                    {t("report.failed")}
                  </Text>
                )}

                <Button onPress={submit} loading={busy} fullWidth>
                  {t("report.submit")}
                </Button>
                <View style={{ height: 8 }} />
                <Button variant="ghost" onPress={() => setOpen(false)} fullWidth>
                  {t("common.cancel")}
                </Button>
              </>
            )}
            </ScrollView>
          </GlassCard>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
