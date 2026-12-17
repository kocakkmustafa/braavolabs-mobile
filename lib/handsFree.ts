import type { RecognitionModule, SpeechModule } from "./voice";
import { createVoiceTurn } from "./voiceTurn";

export const HANDS_FREE = false;
export type VoiceScreen = { stage: "ready" | "permission" | "reading" | "listening" | "failed" }
  | { stage: "review"; text: string };

// A single local turn. No transport or automatic composer updates.
export function createHandsFree(
  mic: RecognitionModule, speech: SpeechModule, current: () => boolean,
  update: (screen: VoiceScreen) => void, draft: (text: string) => void,
) {
  let started = false;
  let closed = false;
  let pending = "";
  const live = () => !closed && current();
  const turn = createVoiceTurn(mic, speech, live, text => {
    if (!live() || text.length > 4000) return;
    pending = text;
    update({ stage: "review", text });
  }, stage => {
    if (live()) update({ stage: stage === "closed" ? "failed" : stage });
  });
  function stop() {
    closed = true;
    pending = "";
    turn.cancel();
  }
  return {
    stop,
    async start(answer: string, locale: string) {
      if (started || !live()) return;
      started = true;
      update({ stage: "permission" });
      await turn.start(answer, locale, true);
    },
    apply() {
      const text = pending;
      const allowed = live();
      stop();
      if (text && allowed) draft(text);
    },
  };
}
