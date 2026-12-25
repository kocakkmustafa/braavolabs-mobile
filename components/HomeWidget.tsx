import { useEffect, useMemo } from "react";
import { AppState, NativeModules, Platform, Text, View } from "react-native";
import { createHomeWidget, HOME_WIDGET, readPending, useHomeWidget, type WidgetBridge, type WidgetWhy } from "../lib/homeWidget";
import { useT } from "../lib/i18n";
import { secureStorage } from "../lib/secureStorage";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { GlassCard } from "./GlassCard";
import { Toggle } from "./Toggle";

function widgetBridge(): WidgetBridge | null {
  if (!HOME_WIDGET || Platform.OS !== "ios") return null;
  const bridge = NativeModules.BraavoHomeWidget as WidgetBridge | undefined;
  return typeof bridge?.publishV1 === "function" ? bridge : null;
}
const owner = () => {
  const { token, userId, tenantId } = getAuthSessionSnapshot();
  return token && userId && tenantId ? JSON.stringify([userId, tenantId]) : null;
};

const away = (): WidgetWhy => {
  const { token, userId, tenantId } = getAuthSessionSnapshot();
  return !token ? "signedOut" : userId && tenantId ? "off" : "noCompany";
};

/** Mounted once, after the stored sign-in is read. Draws nothing. */
export function HomeWidgetSync() {
  const bridge = widgetBridge();
  return bridge && <Sync bridge={bridge} />;
}

function Sync({ bridge }: { bridge: WidgetBridge }) {
  const generation = useAppStore(state => state.sessionGeneration);
  const userId = useAppStore(state => state.user?.id ?? null);
  const tenantId = useAppStore(state => state.tenantId);
  // One for the life of the app: it knows whose number is out there when the account changes.
  const widget = useMemo(() => createHomeWidget({ bridge, storage: secureStorage, owner, away, read: readPending,
    notify: state => useHomeWidget.setState({ state }) }), [bridge]);
  useEffect(() => {
    useHomeWidget.setState({ set: on => { void widget.set(on); } });
    const subscription = AppState.addEventListener("change", phase => { if (phase === "background") void widget.refresh(); });
    return () => { subscription.remove(); widget.stop(); };
  }, [widget]);
  useEffect(() => { void widget.start(); }, [widget, generation, userId, tenantId]);
  return null;
}

/** The row in the notification settings. */
export function HomeWidgetRow() {
  const t = useT();
  const { colors } = useTheme();
  const { state, set } = useHomeWidget();
  if (!widgetBridge()) return null;
  return (
    <GlassCard padding={14} style={{ marginTop: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 14, color: colors.textPrimary, fontFamily: "Inter_600SemiBold" }}>{t("notifications.homeWidget")}</Text>
          <Text style={{ fontSize: 11, marginTop: 2, color: colors.textMuted, fontFamily: "Inter_400Regular" }}>{t("notifications.homeWidgetDesc")}</Text>
        </View>
        <Toggle value={state === "on" || state === "pending"} disabled={state === "pending"}
          accessibilityLabel={t("notifications.homeWidget")} onValueChange={set} />
      </View>
      {state === "failed" && (
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, marginTop: 8, color: colors.danger }}>{t("notifications.homeWidgetFailed")}</Text>
      )}
    </GlassCard>
  );
}
