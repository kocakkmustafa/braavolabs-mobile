import { useCallback, useRef, useState } from "react";
import { AccessibilityInfo, Platform, ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { GlassCard } from "../../components/GlassCard";
import { MeshBackground } from "../../components/MeshBackground";
import { useT } from "../../lib/i18n";
import { exportPersonalData, type NextPart } from "../../lib/personalExport";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

type Status = Exclude<Awaited<ReturnType<typeof exportPersonalData>>, NextPart> | "progress" | "partDone";
type Feedback = { generation: number; status: Status; part: number; retry: boolean };

export default function ExportDataScreen() {
  const t = useT();
  const { colors } = useTheme();
  const generation = useAppStore(s => s.sessionGeneration);
  const token = useAppStore(s => s.token);
  const pending = useRef<AbortController | null>(null);
  // A delayed native press must still belong to the controls that produced it.
  const active = useRef(false);
  const revision = useRef(0);
  const [controls, setControls] = useState(0);
  const retireControls = () => setControls(++revision.current);
  const [continuation, setContinuation] = useState<NextPart | null>(null);
  const next = continuation?.generation === generation ? continuation : null;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const current = feedback?.generation === generation ? feedback : null;
  const busy = current?.status === "progress";
  const retry = current?.retry ?? false;
  const part = next?.part ?? 1;

  function message({ status, part }: Feedback) {
    if (status === "partDone") return `${t("export.partDone", { part })} ${t("export.more")}`;
    if (status === "progress" || status === "failed" || status === "cancelled") {
      return t(`export.${status}`, { part });
    }
    return t(`export.${status}`);
  }

  function report(status: Status) {
    // Preserve the initiating button name while its spinner is visible.
    const update = {
      generation, part, status,
      retry: status === "progress" ? retry :
        status === "failed" || status === "cancelled" || status === "slowDown" || status === "limited",
    };
    setFeedback(update);
    // TalkBack uses the persistent live region. VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message(update));
  }

  useFocusEffect(useCallback(() => {
    active.current = true;
    return () => {
      active.current = false;
      retireControls();
      setFeedback(null);
      pending.current?.abort();
      pending.current = null;
      setContinuation(null);
    };
  }, [generation]));

  function cancel() {
    if (active.current && controls === revision.current) pending.current?.abort();
  }

  async function start() {
    if (!active.current || controls !== revision.current || busy) return;
    const session = getAuthSessionSnapshot();
    if (!token || session.token !== token || session.generation !== generation || pending.current) return;
    const controller = new AbortController();
    retireControls();
    pending.current = controller;
    report("progress");
    const result = await exportPersonalData(session, controller.signal, next ?? undefined);
    if (pending.current !== controller) return;
    retireControls();
    pending.current = null;
    if (!isAuthSessionCurrent(session)) {
      setFeedback(null);
      return;
    }
    if (typeof result === "object") {
      setContinuation(result);
      report("partDone");
      return;
    }
    // Cancellation and transient errors leave the current part available.
    if (result === "expired" || result === "complete") setContinuation(null);
    report(result);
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
          <Text
            accessible={!!current}
            accessibilityLiveRegion="polite"
            style={{ color: colors.textPrimary, ...(current ? { marginBottom: 12 } : { height: 0 }) }}
          >
            {current ? message(current) : ""}
          </Text>
          {next && retry && !busy && (
            <Text style={{ color: colors.textPrimary, marginBottom: 12 }}>{t("export.more")}</Text>
          )}
          <Button onPress={start} fullWidth loading={busy} disabled={!token || Platform.OS === "web"}>
            {retry ? t("export.retry", { part }) : next ? t("export.next", { part }) : t("export.title")}
          </Button>
          {busy && (
            <Button variant="ghost" fullWidth onPress={cancel}>
              {t("export.cancel", { part })}
            </Button>
          )}
        </GlassCard>
      </ScrollView>
    </View>
  );
}
