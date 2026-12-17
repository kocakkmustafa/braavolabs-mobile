import { claimAudio } from "./audioOwner";
import { speakable, speechLang, type RecognitionModule, type SpeechModule } from "./voice";

/**
 * One explicit turn. Not connected to the composer or transport. The host must
 * hold exclusive audio ownership and call cancel before releasing it, including
 * on blur, background, owner change, editing the draft or audio interruption.
 */
export function createVoiceTurn(
  mic: RecognitionModule,
  speaker: SpeechModule,
  current: () => boolean,
  onDraft: (text: string) => void,
  onStage?: (stage: "reading" | "listening" | "closed") => void,
) {
  let phase: "idle" | "permission" | "reading" | "listening" | "closed" = "idle";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const subscriptions: { remove(): void }[] = [];
  let final = "";
  let owner: ReturnType<typeof claimAudio> = null;

  function close(interrupted: boolean, alreadyEnding = false) {
    const previous = phase;
    phase = "closed";
    clearTimeout(timer);
    final = "";
    for (const sub of subscriptions.splice(0)) {
      try { sub.remove(); } catch { /* closed callbacks are inert */ }
    }
    const lease = owner;
    owner = null;
    if (!lease) return;
    onStage?.("closed");
    if (!interrupted) return lease.release();
    if (previous === "reading") {
      try { void Promise.resolve(speaker.stop()).then(lease.release).catch(() => {}); } catch { /* native teardown */ }
    } else if (previous === "listening") {
      try { lease.drainMic(mic, alreadyEnding); } catch { /* fail closed until native end */ }
    } else lease.release();
  }

  const cancel = () => close(true);

  function valid(expected: typeof phase) {
    if (phase !== expected) return false;
    if (current()) return true;
    cancel();
    return false;
  }

  function listen(lang: string) {
    if (!valid("reading")) return;
    phase = "listening";
    onStage?.("listening");
    clearTimeout(timer);
    timer = setTimeout(cancel, 30_000);
    try {
      subscriptions.push(mic.addListener("result", event => {
        if (!valid("listening") || !event.isFinal) return;
        const text = event.results[0]?.transcript;
        final = typeof text === "string" ? text.trim() : "";
      }));
      subscriptions.push(mic.addListener("error", () => close(true, true)));
      subscriptions.push(mic.addListener("end", () => {
        if (phase !== "listening") return;
        const text = current() ? final : "";
        close(false);
        if (text) onDraft(text);
      }));
      mic.start({ lang, interimResults: false, continuous: false, requiresOnDeviceRecognition: true, addsPunctuation: true });
    } catch { close(false); }
  }

  async function start(answer: string, locale: string, consent: boolean) {
    if (consent !== true || !valid("idle")) return;
    const words = speakable(answer);
    if (!words) { onStage?.("closed"); return; }
    owner = claimAudio();
    if (!owner) { onStage?.("closed"); return; }
    phase = "permission";
    timer = setTimeout(cancel, 90_000);
    try {
      if (!mic.isRecognitionAvailable() || !mic.supportsOnDeviceRecognition()) return cancel();
      const permission = await mic.requestPermissionsAsync();
      if (!valid("permission") || permission.granted !== true) return cancel();
      const language = speechLang(locale);
      phase = "reading";
      onStage?.("reading");
      const interrupted = () => { if (phase === "reading") close(false); };
      speaker.speak(words, { language, onDone: () => listen(language), onStopped: interrupted, onError: interrupted });
    } catch { cancel(); }
  }

  return { start, cancel };
}
