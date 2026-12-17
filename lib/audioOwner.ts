import type { RecognitionModule } from "./voice";

let active: symbol | null = null;

// Native recognition events carry no session ID. Never attach a second
// consumer while a previous abort is still draining its global end event.
export function claimAudio() {
  if (active) return null;
  const id = Symbol();
  active = id;
  const release = () => { if (active === id) active = null; };
  function drainMic(mic: RecognitionModule, alreadyEnding = false) {
    const end = mic.addListener("end", () => {
      end.remove();
      release();
    });
    if (!alreadyEnding) mic.abort();
  }
  return { release, drainMic };
}
