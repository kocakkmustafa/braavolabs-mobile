import { useState } from "react";
import { Modal, Pressable, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { Icon } from "./Icon";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";

/**
 * "Report output" affordance for AI-generated content (Apple 1.2 /
 * Google Play AI-GC). Renders as a quiet ghost row; opens a small modal
 * with reason chips + optional note, POSTs to /users/me/report-content
 * and acknowledges. target examples: "run:<id>", "draft:<id>".
 */
const REASON_KEYS = ["harmful", "inaccurate", "spam", "other"] as const;

export function ReportOutputRow({ target }: { target: string }) {
  const { colors } = useTheme();
  const t = useT();
  const token = useAppStore((s) => s.token);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASON_KEYS)[number]>("harmful");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit() {
    if (!token || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.reportContent(token, {
        target,
        reason,
        details: note.trim() || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setDone(true);
      setTimeout(() => {
        setOpen(false);
        setDone(false);
        setNote("");
      }, 1400);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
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

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View
          style={{
            flex: 1,
            backgroundColor: colors.overlay,
            justifyContent: "center",
            padding: 20,
          }}
        >
          <GlassCard style={{ borderRadius: 20, padding: 20 }}>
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
                        accessibilityRole="button"
                        style={{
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
                  <Text style={{ color: colors.danger, fontSize: 12, marginBottom: 10 }}>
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
          </GlassCard>
        </View>
      </Modal>
    </>
  );
}
