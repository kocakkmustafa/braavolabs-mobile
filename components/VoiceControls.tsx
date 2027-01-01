import { HandsFree } from "./HandsFree";
import { HANDS_FREE } from "../lib/handsFree";
import { useNavigation } from "expo-router";
import { claimAudio } from "../lib/audioOwner";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, Text } from "react-native";
import { Svg, Path, Rect } from "react-native-svg";
import { useLocale, useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { DICTATION_PLATFORMS, loadVoiceModules, speakText, startDictation, type DictationError } from "../lib/voice";

/**
 * Plan 5.9: dictate into a composer and read an answer aloud. Both render nothing on a
 * build without the native modules (see lib/voice.ts), so screens can always mount them.
 */
const voice = loadVoiceModules(Platform.OS);

const LOOK_AGAIN_MS = [1_000, 4_000, 16_000];

/**
 * The recognizer, once the phone says it is available. iOS can answer "not available" when the app starts and change its
 * mind, and the library reports no such change, so ask again: a few times, and whenever the app becomes active.
 */
function useRecognition() {
  const [recognition, setRecognition] = useState(voice.recognition);
  useEffect(() => {
    if (recognition || !DICTATION_PLATFORMS.includes(Platform.OS)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (turn: number) => {
      clearTimeout(timer);
      voice.recognition ??= loadVoiceModules(Platform.OS).recognition;
      if (voice.recognition) setRecognition(voice.recognition);
      else if (turn < LOOK_AGAIN_MS.length) timer = setTimeout(() => look(turn + 1), LOOK_AGAIN_MS[turn]);
    };
    // It was asked when the app started. On iOS the question holds up the app's code while the system answers, so not
    // again in the middle of the screen opening.
    timer = setTimeout(() => look(1), LOOK_AGAIN_MS[0]);
    const active = AppState.addEventListener("change", next => { if (next === "active") look(0); });
    return () => { clearTimeout(timer); active.remove(); };
  }, [recognition]);
  return recognition;
}

/** How long after the user's answer the app may take to become active again before the press no longer counts. */
const RETURN_MS = 5_000;

function useAudioSession() {
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const live = useRef<{ cancel(): void; stop?: () => void; draft?: string } | null>(null);
  const generation = useAppStore(state => state.sessionGeneration);
  useLayoutEffect(() => () => live.current?.cancel(), [navigation, generation]);

  function begin() {
    const owner = getAuthSessionSnapshot();
    const focused = () => navigation.isFocused() && AppState.currentState === "active";
    if (!owner.token || owner.generation !== generation || !focused() || live.current) return;
    const lease = claimAudio();
    if (!lease) return;
    const controller = new AbortController();
    const { signal } = controller;
    let draining = false;
    let asking = false;
    let returned: (() => void) | undefined;
    // Resolves once the app is active, or once the session is cancelled.
    const foreground = () => new Promise<void>(resolve => {
      if (signal.aborted || AppState.currentState === "active") return resolve();
      const answered = Date.now();
      const timer = setTimeout(() => session.cancel(), RETURN_MS);
      signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      returned = () => {
        returned = undefined;
        // Android pauses timers in the background, so a late return is judged by the clock.
        if (Date.now() - answered > RETURN_MS) return session.cancel();
        clearTimeout(timer);
        resolve();
      };
    });
    const session = {
      draft: undefined as string | undefined,
      stop: undefined as (() => void) | undefined,
      cancel: () => finish(true),
      finish: () => finish(false),
      signal,
      current: () => live.current === session && focused() && isAuthSessionCurrent(owner),
      /** A system permission window takes the app out of "active"; that alone does not end the session. */
      ask: async <T,>(request: () => Promise<T>): Promise<T> => {
        asking = true;
        try { return await request(); } finally {
          asking = false;
          await foreground();
        }
      },
      drain: (stop: () => void | Promise<void>) => {
        draining = true;
        try { void Promise.resolve(stop()).then(lease.release).catch(() => {}); } catch { /* fail closed */ }
      },
      abortMic: (alreadyEnding: boolean) => {
        draining = true;
        try { if (voice.recognition) lease.drainMic(voice.recognition, alreadyEnding); } catch { /* wait for native end */ }
      },
    };
    live.current = session;
    setBusy(true);
    const blur = navigation.addListener("blur", session.cancel);
    const background = AppState.addEventListener("change", next => {
      if (next === "active") return returned?.();
      // iOS covers the app with "inactive", so "background" means it was left. Android reports "background" for both;
      // there the microphone waits for the app to be active again.
      if (asking && (next === "inactive" || Platform.OS === "android")) return;
      if (returned && next === "inactive") return;
      session.cancel();
    });
    const auth = useAppStore.subscribe(() => {
      if (!isAuthSessionCurrent(owner)) session.cancel();
    });
    function finish(cancel: boolean) {
      if (live.current !== session) return;
      live.current = null;
      blur();
      background.remove();
      auth();
      setBusy(false);
      if (cancel) controller.abort();
      if (!draining) lease?.release();
    }
    return session;
  }
  return { live, busy, begin };
}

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
  const recognition = useRecognition();
  const { live, busy: listening, begin } = useAudioSession();
  useLayoutEffect(() => {
    if (live.current && (disabled || draft !== live.current.draft)) live.current.cancel();
  }, [draft, disabled, live]);
  if (!recognition) return null;

  const message = (kind: DictationError, detail: string) =>
    kind === "denied" ? t("voice.denied") : kind === "unavailable" ? t("voice.unavailable") : t("voice.failed", { detail });

  const toggle = async () => {
    if (live.current) {
      try {
        if (live.current.stop) live.current.stop();
        else live.current.cancel();
      } catch { live.current?.cancel(); }
      return;
    }
    if (disabled) return;
    const session = begin();
    if (!session) return;
    session.draft = draft;
    try {
      const result = await startDictation(recognition, locale, draft, {
        onText: text => {
          if (!session.current()) return;
          session.draft = text;
          onDraft(text);
        },
        onEnd: error => {
          const valid = session.current();
          session.finish();
          if (valid && error && error.kind !== "no-speech") onError?.(message(error.kind, error.detail));
        },
      }, session.signal, session.abortMic, session.ask);
      if (result.started && session.current()) session.stop = result.stop;
    } catch { session.cancel(); }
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
        width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center",
        backgroundColor: listening ? colors.danger + "22" : colors.surfaceVariant,
        borderWidth: 1, borderColor: listening ? colors.danger : "transparent",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <IconMic color={listening ? colors.danger : colors.textMuted} />
    </Pressable>
  );
}

export function SpeakButton({ text, handsFree }: { text: string; handsFree?: { generation: number; onDraft(value: string): void } }) {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const { live, busy: reading, begin } = useAudioSession();
  useLayoutEffect(() => () => live.current?.cancel(), [text, live]);
  if (!voice.speech || !text.trim()) return null;
  const speech = voice.speech;

  const toggle = async () => {
    if (live.current) { live.current.cancel(); return; }
    const session = begin();
    if (!session) return;
    session.signal.addEventListener("abort", () => session.drain(() => speech.stop()), { once: true });
    try {
      if (!await speakText(speech, text, locale, session.finish, session.signal)) session.finish();
    } catch { session.cancel(); }
  };

  return (
    <>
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
      {HANDS_FREE && handsFree && voice.recognition && (
        <HandsFree key={handsFree.generation} text={text} mic={voice.recognition} speech={speech} {...handsFree} />
      )}
    </>
  );
}
