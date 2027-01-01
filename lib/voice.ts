/**
 * Voice in and out for the chat composers (plan 5.9, mobile), on the phone's own
 * speech services:
 *
 * - Dictation: expo-speech-recognition (iOS Speech framework / Android
 *   SpeechRecognizer). On-device recognition is asked for whenever the device
 *   supports it, so audio stays on the phone; otherwise the OS speech service
 *   handles it (Apple or Google), never a Braavolabs server.
 * - Read aloud: expo-speech with the system voices for the app language.
 *
 * Both native modules arrive with the next native build; until then (and in
 * Expo Go or tests) `loadVoiceModules()` returns nulls and the buttons stay
 * hidden. Dictated text only fills the composer: sending stays the user's tap.
 *
 * Dictation runs on iOS and Android (DICTATION_PLATFORMS). On Android it needs
 * RECORD_AUDIO in app.json `permissions`; the Play Data Safety draft declares
 * "Voice or sound recordings" (collected, ephemeral, not shared) to match, and
 * scripts/check-store-preparation.cjs fails if the permission and the
 * declaration drift apart.
 */
import type { Locale } from "./localeRegistry";

/** App locale → BCP-47 tag the speech services expect. */
const SPEECH_LANG: Record<Locale, string> = {
  en: "en-US", tr: "tr-TR", "es-419": "es-419", "pt-BR": "pt-BR", de: "de-DE", fr: "fr-FR", ja: "ja-JP",
  ar: "ar-SA", it: "it-IT", ko: "ko-KR", id: "id-ID", pl: "pl-PL", hi: "hi-IN", "zh-Hans": "zh-CN",
};
export const speechLang = (locale: string): string => SPEECH_LANG[locale as Locale] ?? "en-US";

/** Join without doubling spaces: "draft" + "the post" → "draft the post". */
export function appendSpoken(before: string, spoken: string): string {
  const s = spoken.trim();
  if (!s) return before;
  return before && !/\s$/.test(before) ? `${before} ${s}` : `${before}${s}`;
}

/** Markdown and code read badly aloud: keep the words, drop the markup, links and fenced code. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~>|]+/g, " ")
    .split("\n").map(line => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n")
    .slice(0, 4_000);
}

// ── native module seams (the subset we use) ──────────────────────────────────

type Subscription = { remove(): void };
export interface RecognitionModule {
  requestPermissionsAsync(): Promise<{ granted: boolean; canAskAgain?: boolean }>;
  isRecognitionAvailable(): boolean;
  supportsOnDeviceRecognition(): boolean;
  start(options: { lang: string; interimResults: boolean; continuous: boolean; requiresOnDeviceRecognition: boolean; addsPunctuation: boolean }): void;
  stop(): void;
  abort(): void;
  addListener(event: "result", cb: (e: { isFinal: boolean; results: Array<{ transcript: string }> }) => void): Subscription;
  addListener(event: "error", cb: (e: { error: string; message: string }) => void): Subscription;
  addListener(event: "end", cb: () => void): Subscription;
}
export interface SpeechModule {
  speak(text: string, options: { language: string; onDone?: () => void; onStopped?: () => void; onError?: () => void }): void;
  stop(): Promise<void> | void;
}

export interface VoiceModules { recognition: RecognitionModule | null; speech: SpeechModule | null }

/** Where dictation may run (see the header for the Android store declaration). */
export const DICTATION_PLATFORMS: readonly string[] = ["ios", "android"];

/** Static requires (Metro bundles only literal module ids); injectable for tests. */
const NATIVE = {
  recognition: () => (require("expo-speech-recognition") as { ExpoSpeechRecognitionModule?: RecognitionModule }).ExpoSpeechRecognitionModule,
  speech: () => require("expo-speech") as SpeechModule,
};

/** The native modules, or nulls on a build that does not have them yet. */
export function loadVoiceModules(
  platform: string,
  load: { recognition: () => RecognitionModule | undefined; speech: () => SpeechModule | undefined } = NATIVE,
): VoiceModules {
  const tryLoad = <T>(fn: () => T | undefined): T | null => { try { return fn() ?? null; } catch { return null; } };
  const recognition = DICTATION_PLATFORMS.includes(platform) ? tryLoad(load.recognition) : null;
  const speech = tryLoad(load.speech);
  return {
    recognition: recognition && typeof recognition.start === "function" && tryLoad(() => recognition.isRecognitionAvailable()) ? recognition : null,
    speech: speech && typeof speech.speak === "function" ? speech : null,
  };
}

// ── dictation ────────────────────────────────────────────────────────────────

export type DictationError = "denied" | "unavailable" | "no-speech" | "network" | "failed";

export interface DictationHandlers {
  /** The composer text so far: what was there before plus what was heard (interim included). */
  onText(text: string): void;
  onEnd(error?: { kind: DictationError; detail: string }): void;
}

const ERROR_KIND: Record<string, DictationError> = {
  "not-allowed": "denied", "service-not-allowed": "denied", "language-not-supported": "unavailable",
  "no-speech": "no-speech", "speech-timeout": "no-speech", network: "network",
};

/**
 * One utterance into the composer. Resolves once listening started (true) or could not
 * start (false, with `onEnd(error)` already called). `stop()` ends it and keeps the words.
 */
export async function startDictation(mod: RecognitionModule, locale: string, before: string, h: DictationHandlers, signal?: AbortSignal, abortNative = (alreadyEnding: boolean) => { if (!alreadyEnding) mod.abort(); }, ask = (request: () => ReturnType<RecognitionModule["requestPermissionsAsync"]>) => request()): Promise<{ started: boolean; stop(): void }> {
  const subs: Subscription[] = [];
  let heard = "";
  let failure: { kind: DictationError; detail: string } | undefined;
  let ended = false;
  let ending = false;
  const interrupt = () => {
    if (ended) return;
    ended = true;
    subs.forEach(s => s.remove());
    abortNative(ending);
  };
  const finish = () => {
    signal?.removeEventListener("abort", interrupt);
    if (ended) return;
    ended = true;
    subs.forEach(s => s.remove());
    h.onText(appendSpoken(before, heard));
    h.onEnd(failure);
  };
  const perm = await ask(() => mod.requestPermissionsAsync()).catch(() => ({ granted: false }));
  if (signal?.aborted) return { started: false, stop() {} };
  if (!perm.granted) { failure = { kind: "denied", detail: "permission" }; finish(); return { started: false, stop() {} }; }
  try {
    signal?.addEventListener("abort", interrupt, { once: true });
    subs.push(mod.addListener("result", e => {
      if (ended) return;
      heard = e.results[0]?.transcript ?? heard;
      h.onText(appendSpoken(before, heard));
    }));
    subs.push(mod.addListener("error", e => {
      ending = true;
      if (e.error === "aborted") return; // our own stop
      failure = { kind: ERROR_KIND[e.error] ?? "failed", detail: String(e.error).slice(0, 60) };
    }));
    subs.push(mod.addListener("end", finish));
    mod.start({
      lang: speechLang(locale), interimResults: true, continuous: false, addsPunctuation: true,
      // Keep audio on the phone when the device can recognise offline.
      requiresOnDeviceRecognition: (() => { try { return mod.supportsOnDeviceRecognition(); } catch { return false; } })(),
    });
  } catch (error) {
    failure = { kind: "failed", detail: String(error instanceof Error ? error.message : error).slice(0, 60) };
    finish();
    return { started: false, stop() {} };
  }
  return { started: true, stop: () => { if (!ended) mod.stop(); } };
}

// ── read aloud ───────────────────────────────────────────────────────────────

/** Speak `text` in the app language; any earlier reading stops first. False when there is nothing to say. */
export async function speakText(mod: SpeechModule, text: string, locale: string, onEnd?: () => void, signal?: AbortSignal): Promise<boolean> {
  const words = speakable(text);
  if (!words) return false;
  await mod.stop();
  if (signal?.aborted) return false;
  mod.speak(words, { language: speechLang(locale), onDone: onEnd, onStopped: onEnd, onError: onEnd });
  return true;
}
