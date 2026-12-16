import { useCallback, useRef, useState } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { GlassCard } from "../../components/GlassCard";
import { MeshBackground } from "../../components/MeshBackground";
import { useT } from "../../lib/i18n";
import { exportPersonalData, type NextPart } from "../../lib/personalExport";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

export default function ExportDataScreen() {
  const t = useT();
  const { colors } = useTheme();
  const generation = useAppStore(s => s.sessionGeneration);
  const token = useAppStore(s => s.token);
  const pending = useRef<AbortController | null>(null);
  const [continuation, setContinuation] = useState<NextPart | null>(null);
  const next = continuation?.generation === generation ? continuation : null;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    setBusy(false);
    setNote(null);
    return () => {
      pending.current?.abort();
      pending.current = null;
      setContinuation(null);
    };
  }, [generation]));

  async function start() {
    const session = getAuthSessionSnapshot();
    if (!token || session.token !== token || session.generation !== generation || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNote(null);
    const result = await exportPersonalData(session, controller.signal, next ?? undefined);
    if (pending.current !== controller) return;
    pending.current = null;
    setBusy(false);
    if (!isAuthSessionCurrent(session)) return;
    if (typeof result === "object") {
      setContinuation(result);
      return;
    }
    // Cancellation and transient errors leave the current part available.
    if (result === "expired" || result === "complete") setContinuation(null);
    if (result === "cancelled" || result === "shared") return;
    setNote(result === "failed" ? "common.error" : `export.${result}`);
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={t("export.title")} />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <GlassCard padding={16}>
          <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 22, marginBottom: 16 }}>
            {t(Platform.OS === "android" ? "export.folder" : "export.share")}
          </Text>
          {next && (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary, marginBottom: 12 }}>
              {t("export.more")}
            </Text>
          )}
          <Button onPress={start} fullWidth loading={busy} disabled={!token || Platform.OS === "web"}>
            {next ? t("export.next", { part: next.part }) : t("export.title")}
          </Button>
          {busy && (
            <Button variant="ghost" fullWidth onPress={() => pending.current?.abort()}>
              {t("common.cancel")}
            </Button>
          )}
          {note && (
            <Text accessibilityRole="alert" style={{ color: colors.textPrimary, marginTop: 12 }}>{t(note)}</Text>
          )}
        </GlassCard>
      </ScrollView>
    </View>
  );
}
