import { useCallback, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { GlassCard } from "../../components/GlassCard";
import { MeshBackground } from "../../components/MeshBackground";
import {
  externalAutomationEnabled, fetchConnections, fetchHealths, UNKNOWN_HEALTH,
  type ExternalConnectionRow, type HealthVerdict, type HealthView,
} from "../../lib/externalAutomation";
import { externalCopy } from "../../lib/externalAutomationCopy";
import { controlCopy } from "../../lib/externalControlCopy";
import { formatDate, useT } from "../../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

const REFRESH_MS = 60_000;
/** What needs a look stands first; a connection that is switched off stands last. */
const ORDER: Record<HealthVerdict, number> = { LATE: 0, NO_SUCCESS: 1, UNKNOWN: 2, OK: 3 };
type Shown = { rows: ExternalConnectionRow[]; health: Map<string, HealthView> };

/** MOB-14: are the connected automations still working? Only looks; one opens with its history and controls. */
export default function AutomationsScreen() {
  const generation = useAppStore(s => s.sessionGeneration);
  if (!externalAutomationEnabled()) return <Redirect href="/settings" />;
  return <Automations key={generation} />;
}

function Automations() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const [shown, setShown] = useState<Shown | "loading" | "error">("loading");
  const [reading, setReading] = useState(false);
  const visit = useRef(0);
  const load = useCallback(async () => {
    const owner = getAuthSessionSnapshot();
    if (!owner.token) return;
    const mine = ++visit.current;
    const current = () => mine === visit.current && isAuthSessionCurrent(owner);
    setReading(true);
    try {
      const rows = await fetchConnections(owner.token);
      if (!current()) return;
      const health = await fetchHealths(owner.token, rows);
      if (current()) setShown({ rows, health });
    } catch {
      // An old list must not go on saying that all is well.
      if (current()) setShown("error");
    } finally {
      if (current()) setReading(false);
    }
  }, []);
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => { clearInterval(timer); visit.current++; setReading(false); setShown("loading"); };
  }, [load]));

  const muted = { color: colors.textSecondary };
  const place = (row: ExternalConnectionRow, health: Map<string, HealthView>) =>
    row.enabled ? ORDER[(health.get(row.id) ?? UNKNOWN_HEALTH).verdict] : 4;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={externalCopy("title")} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}
        refreshControl={<RefreshControl refreshing={reading && shown !== "loading"} onRefresh={() => void load()} />}>
        {shown === "loading" ? <Text style={muted}>{t("common.loading")}</Text> : null}
        {shown === "error" ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{externalCopy("loadFailed")}</Text> : null}
        {typeof shown === "object" && shown.rows.length === 0 ? <Text style={muted}>{externalCopy("empty")}</Text> : null}
        {typeof shown === "object" ? [...shown.rows].sort((a, b) => place(a, shown.health) - place(b, shown.health)).map(row => {
          const health = shown.health.get(row.id) ?? UNKNOWN_HEALTH;
          return (
            <GlassCard key={row.id} style={{ gap: 4 }}>
              <Pressable accessibilityRole="button" accessibilityHint={controlCopy("openDetails")} style={{ gap: 4, minHeight: 44 }}
                onPress={() => router.push({ pathname: "/settings/automation/[id]", params: { id: row.id } })}>
                <Text style={{ color: colors.textPrimary, fontWeight: "600" }}>{row.label}</Text>
                <Text style={muted}>{row.platform}</Text>
                {!row.enabled ? <Text style={muted}>{externalCopy("paused")}</Text> : <>
                  <Text style={{ color: health.verdict === "OK" ? colors.textPrimary : colors.errorTone }}>{externalCopy(health.verdict)}</Text>
                  {health.lastSuccessAt ? (
                    <Text style={muted}>{externalCopy("lastSuccess").replace("{date}", formatDate(health.lastSuccessAt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</Text>
                  ) : null}
                  {health.basis === "started" ? <Text style={muted}>{externalCopy("started")}</Text> : null}
                  {health.verdict !== "UNKNOWN" && health.pollError ? <Text style={muted}>{externalCopy("pollError")}</Text> : null}
                </>}
                <Text style={{ color: colors.textPrimary, textDecorationLine: "underline" }}>{controlCopy("history")}</Text>
              </Pressable>
            </GlassCard>
          );
        }) : null}
        {shown === "error" ? <Button variant="ghost" loading={reading} onPress={() => void load()}>{t("common.retry")}</Button> : null}
      </ScrollView>
    </View>
  );
}
