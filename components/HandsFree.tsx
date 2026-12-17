import { useLayoutEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale, useT } from "../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { createHandsFree, type VoiceScreen } from "../lib/handsFree";
import type { RecognitionModule, SpeechModule } from "../lib/voice";

export function HandsFree({ text, mic, speech, onDraft, generation }: {
  text: string; mic: RecognitionModule; speech: SpeechModule; onDraft(text: string): void; generation: number;
}) {
  const t = useT();
  const locale = useLocale();
  const navigation = useNavigation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<VoiceScreen | null>(null);
  const [flow, setFlow] = useState<ReturnType<typeof createHandsFree> | null>(null);
  const active = useRef<ReturnType<typeof createHandsFree> | null>(null);
  const mounted = useRef(false);

  function close() {
    const previous = active.current;
    active.current = null;
    previous?.stop();
    setScreen(null);
    setFlow(null);
  }

  useLayoutEffect(() => {
    mounted.current = true;
    const blur = navigation.addListener("blur", close);
    const background = AppState.addEventListener("change", state => {
      if (state !== "active") close();
    });
    const auth = useAppStore.subscribe(state => {
      if (!state.token || !state.aiConsentAt || state.sessionGeneration !== generation) close();
    });
    return () => {
      mounted.current = false;
      blur();
      background.remove();
      auth();
      close();
    };
  }, [navigation, generation, text, locale]);

  function open() {
    const owner = getAuthSessionSnapshot();
    const valid = () => mounted.current && !!owner.token && owner.generation === generation &&
      isAuthSessionCurrent(owner) && !!useAppStore.getState().aiConsentAt &&
      navigation.isFocused() && AppState.currentState === "active";
    if (!valid() || active.current) return;
    active.current = createHandsFree(mic, speech, valid, setScreen, onDraft);
    setFlow(active.current);
    setScreen({ stage: "ready" });
  }

  const stage = screen?.stage;
  const running = stage === "permission" || stage === "reading" || stage === "listening";
  return (
    <>
      <Pressable accessibilityRole="button" onPress={open} style={{ minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: colors.primary }}>{t("voice.handsFree")}</Text>
      </Pressable>
      {screen && flow && <Modal visible onRequestClose={close} presentationStyle="fullScreen">
        <View style={{ flex: 1, backgroundColor: colors.surface, paddingHorizontal: 24,
          paddingTop: insets.top + 24, paddingBottom: insets.bottom + 20, gap: 16 }}>
          <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 24, fontWeight: "700" }}>{t("voice.handsFree")}</Text>
          <ScrollView style={{ flex: 1 }}>
            <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, fontSize: 18 }}>
              {stage === "permission" ? t("common.loading") : stage === "reading" ? t("voice.speak") :
                stage === "listening" ? t("voice.dictate") : stage === "failed" ? t("voice.turnEnded") : t("voice.turnNotice")}
            </Text>
            <Text style={{ marginTop: 24, fontSize: 20, color: colors.textPrimary }}>
              {screen.stage === "review" ? screen.text : text}
            </Text>
          </ScrollView>
          {(stage === "ready" || stage === "review") &&
            <Pressable accessibilityRole="button" onPress={() => {
              if (active.current !== flow) return;
              if (stage === "ready") void flow.start(text, locale);
              else { flow.apply(); close(); }
            }} style={{ minHeight: 60, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: colors.surfaceVariant }}>
              <Text style={{ color: colors.textPrimary, fontSize: 18 }}>{stage === "ready" ? t("voice.beginTurn") : t("voice.applyDraft")}</Text>
            </Pressable>}
          <Pressable accessibilityRole="button" onPress={close} style={{ minHeight: 64, alignItems: "center",
            justifyContent: "center", borderRadius: 16, borderColor: colors.danger, borderWidth: 2 }}>
            <Text style={{ color: colors.danger, fontSize: 20, fontWeight: "700" }}>
              {running ? t("voice.stopTurn") : t("common.cancel")}
            </Text>
          </Pressable>
        </View>
      </Modal>}
    </>
  );
}
