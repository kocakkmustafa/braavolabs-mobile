import { useLayoutEffect, useRef, useState } from "react";
import { AppState, NativeModules, Platform, Pressable, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { receiveDraft, SHARE_DRAFT, type DraftPort, type ReceiveState } from "../lib/shareDraft";

type Props = { generation: number; apply(text: string): void };

export function ShareDraftControl(props: Props) {
  if (!SHARE_DRAFT || Platform.OS !== "ios" || process.env.EXPO_PUBLIC_MOCK === "1") return null;
  const port = NativeModules.BraavoShareDraft as DraftPort | undefined;
  if (!port?.arm || !port.take || !port.cancel) return null;
  return <Receiver {...props} port={port} />;
}

function Receiver({ generation, apply, port }: Props & { port: DraftPort }) {
  const navigation = useNavigation();
  const t = useT();
  const { colors } = useTheme();
  const [state, show] = useState<ReceiveState>("idle");
  const session = useRef<ReturnType<typeof receiveDraft> | null>(null);
  useLayoutEffect(() => {
    const owner = getAuthSessionSnapshot();
    const flow = receiveDraft(port, () => !!owner.token && owner.generation === generation &&
      isAuthSessionCurrent(owner) && navigation.isFocused() && AppState.currentState === "active", apply, show);
    session.current = flow;
    const blur = navigation.addListener("blur", flow.cancel);
    const off = useAppStore.subscribe(() => { if (!isAuthSessionCurrent(owner)) flow.cancel(); });
    return () => { session.current = null; blur(); off(); flow.cancel(); };
  }, [generation, port, navigation, apply]);
  const active = state === "waiting" || state === "ready";
  return (
    <View style={{ gap: 4 }}>
      {state === "ready" && <Text style={{ color: colors.textSecondary }}>{t("chat.shareNotice")}</Text>}
      {state === "failed" && <Text accessibilityRole="alert" style={{ color: colors.danger }}>{t("chat.shareFailed")}</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Pressable accessibilityRole="button" disabled={state === "waiting"}
          onPress={() => state === "ready" ? session.current?.take() : session.current?.arm()}
          style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: colors.primary }}>{state === "ready" ? t("chat.shareImport") : state === "waiting" ? t("common.loading") : t("chat.shareArm")}</Text>
        </Pressable>
        {active && <Pressable accessibilityRole="button" onPress={() => session.current?.cancel()}
          style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: colors.danger }}>{t("common.cancel")}</Text>
        </Pressable>}
      </View>
    </View>
  );
}
