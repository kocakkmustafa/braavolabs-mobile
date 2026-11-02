import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text } from "react-native";
import { Svg, Path, Rect } from "react-native-svg";
import { useLocale, useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { loadVoiceModules, speakText, startDictation, type DictationError } from "../lib/voice";

/**
 * Plan 5.9: dictate into a composer and read an answer aloud. Both render nothing on a
 * build without the native modules (see lib/voice.ts), so screens can always mount them.
 */
const voice = loadVoiceModules(Platform.OS);

/** Only one answer is read at a time: the reading card registers how to reset itself. */
let resetReading: (() => void) | null = null;

function IconMic({ color }: { color: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
      <Rect x={9} y={3} width={6} height={11} rx={3} stroke={color} strokeWidth={2} />
      <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function MicButton({ draft, onDraft, disabled, onError }: {
  draft: string;
  onDraft: (text: string) => void;
  disabled?: boolean;
  /** A short, localized line for the screen's notice area. */
  onError?: (message: string) => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const [listening, setListening] = useState(false);
  const session = useRef<{ stop(): void } | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; session.current?.stop(); }, []);
  if (!voice.recognition) return null;
  const recognition = voice.recognition;

  const message = (kind: DictationError, detail: string) =>
    kind === "denied" ? t("voice.denied") : kind === "unavailable" ? t("voice.unavailable") : t("voice.failed", { detail });

  const toggle = async () => {
    if (listening) { session.current?.stop(); return; }
    setListening(true);
    const s = await startDictation(recognition, locale, draft, {
      onText: (text) => { if (mounted.current) onDraft(text); },
      onEnd: (error) => {
        session.current = null;
        if (!mounted.current) return;
        setListening(false);
        if (error && error.kind !== "no-speech") onError?.(message(error.kind, error.detail));
      },
    });
    if (s.started) session.current = s;
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={listening ? t("voice.stopDictation") : t("voice.dictate")}
      accessibilityState={{ disabled: !!disabled, selected: listening }}
      disabled={disabled}
      onPress={() => void toggle()}
      hitSlop={6}
      style={{
        width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center",
        backgroundColor: listening ? colors.danger + "22" : colors.surfaceVariant,
        borderWidth: 1, borderColor: listening ? colors.danger : "transparent",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <IconMic color={listening ? colors.danger : colors.textMuted} />
    </Pressable>
  );
}

export function SpeakButton({ text }: { text: string }) {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const [reading, setReading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
    if (resetReading === reset) { resetReading = null; void voice.speech?.stop(); }
  }, []);
  // Stable per instance so the cleanup above can compare it.
  const reset = useRef(() => { if (mounted.current) setReading(false); }).current;
  if (!voice.speech || !text.trim()) return null;
  const speech = voice.speech;

  const toggle = async () => {
    if (reading) { await speech.stop(); reset(); resetReading = null; return; }
    resetReading?.();
    resetReading = reset;
    if (await speakText(speech, text, locale, () => { reset(); if (resetReading === reset) resetReading = null; })) setReading(true);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={reading ? t("voice.stopSpeaking") : t("voice.speak")}
      accessibilityState={{ selected: reading }}
      onPress={() => void toggle()}
      hitSlop={8}
      style={{ alignSelf: "flex-start", paddingVertical: 4 }}
    >
      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: reading ? colors.primary : colors.textFaint }}>
        {reading ? t("voice.stopSpeaking") : t("voice.speak")}
      </Text>
    </Pressable>
  );
}
