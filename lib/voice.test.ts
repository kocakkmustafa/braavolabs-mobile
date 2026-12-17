import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "./localeRegistry";
import {
  appendSpoken, DICTATION_PLATFORMS, loadVoiceModules, speakable, speakText, speechLang, startDictation,
  type RecognitionModule, type SpeechModule,
} from "./voice";

type Listener = (e: any) => void;
function fakeRecognition(o: { granted?: boolean; onDevice?: boolean; available?: boolean } = {}) {
  const listeners: Record<string, Listener[]> = {};
  const started: unknown[] = [];
  const mod = {
    requestPermissionsAsync: vi.fn(async () => ({ granted: o.granted ?? true })),
    isRecognitionAvailable: () => o.available ?? true,
    supportsOnDeviceRecognition: () => o.onDevice ?? true,
    start: vi.fn((opts: unknown) => { started.push(opts); }),
    stop: vi.fn(() => emit("end", null)),
    abort: vi.fn(() => emit("end", null)),
    addListener: (event: string, cb: Listener) => {
      (listeners[event] ??= []).push(cb);
      return { remove: () => { listeners[event] = listeners[event].filter(l => l !== cb); } };
    },
  };
  const emit = (event: string, e: unknown) => [...(listeners[event] ?? [])].forEach(l => l(e));
  return { mod: mod as unknown as RecognitionModule, raw: mod, emit, started, listeners };
}

describe("mobile voice helpers (plan 5.9)", () => {
  it("maps every app locale to a speech language", () => {
    for (const l of SUPPORTED_LOCALES) expect(speechLang(l), l).toMatch(/^[a-z]{2}-[A-Z0-9]{2,3}$/);
    expect(speechLang("tr")).toBe("tr-TR");
    expect(speechLang("xx")).toBe("en-US");
  });

  it("joins dictated words and reads words, not markup", () => {
    expect(appendSpoken("Taslak:", " lansman ")).toBe("Taslak: lansman");
    expect(appendSpoken("a ", "b")).toBe("a b");
    expect(appendSpoken("a", "")).toBe("a");
    expect(speakable("## Plan\n- **Ship** `Monday`, see [notes](https://x.example)\n```\ncode\n```\nDone.")).toBe("Plan\nShip Monday, see notes\nDone.");
  });

  it("offers dictation on iOS and Android and hides modules a build does not have", () => {
    expect(DICTATION_PLATFORMS).toEqual(["ios", "android"]);
    const { mod } = fakeRecognition();
    const speech = { speak: vi.fn(), stop: vi.fn() } as unknown as SpeechModule;
    expect(loadVoiceModules("ios", { recognition: () => mod, speech: () => speech })).toEqual({ recognition: mod, speech });
    expect(loadVoiceModules("android", { recognition: () => mod, speech: () => speech })).toEqual({ recognition: mod, speech });
    expect(loadVoiceModules("web", { recognition: () => mod, speech: () => speech })).toEqual({ recognition: null, speech });
    expect(loadVoiceModules("ios", { recognition: () => { throw new Error("Cannot find native module"); }, speech: () => undefined })).toEqual({ recognition: null, speech: null });
    expect(loadVoiceModules("ios", { recognition: () => fakeRecognition({ available: false }).mod, speech: () => speech }).recognition).toBeNull();
  });
});

describe("startDictation", () => {
  it("asks permission, listens in the app language on-device, and fills the composer as words arrive", async () => {
    const f = fakeRecognition();
    const texts: string[] = []; const onEnd = vi.fn();
    const s = await startDictation(f.mod, "tr", "Taslak:", { onText: t => texts.push(t), onEnd });
    expect(s.started).toBe(true);
    expect(f.started).toEqual([{ lang: "tr-TR", interimResults: true, continuous: false, requiresOnDeviceRecognition: true, addsPunctuation: true }]);
    f.emit("result", { isFinal: false, results: [{ transcript: "lansman" }] });
    f.emit("result", { isFinal: true, results: [{ transcript: "lansman yazısı" }] });
    s.stop();
    expect(texts).toEqual(["Taslak: lansman", "Taslak: lansman yazısı", "Taslak: lansman yazısı"]);
    expect(onEnd).toHaveBeenCalledWith(undefined);
    expect(Object.values(f.listeners).every(l => l.length === 0)).toBe(true);
    s.stop();
    expect(f.raw.stop).toHaveBeenCalledTimes(1);
  });

  it("uses network recognition only where on-device is not supported", async () => {
    const f = fakeRecognition({ onDevice: false });
    await startDictation(f.mod, "en", "", { onText: () => {}, onEnd: () => {} });
    expect((f.started[0] as { requiresOnDeviceRecognition: boolean }).requiresOnDeviceRecognition).toBe(false);
  });

  it("reports a refused permission without starting, maps errors, and ignores its own abort", async () => {
    const denied = fakeRecognition({ granted: false });
    const onEnd = vi.fn();
    expect((await startDictation(denied.mod, "en", "x", { onText: () => {}, onEnd })).started).toBe(false);
    expect(onEnd).toHaveBeenCalledWith({ kind: "denied", detail: "permission" });
    expect(denied.raw.start).not.toHaveBeenCalled();

    const f = fakeRecognition();
    const ends: unknown[] = [];
    await startDictation(f.mod, "en", "", { onText: () => {}, onEnd: e => ends.push(e) });
    f.emit("error", { error: "aborted", message: "" });
    f.emit("end", null);
    await startDictation(f.mod, "en", "", { onText: () => {}, onEnd: e => ends.push(e) });
    f.emit("error", { error: "language-not-supported", message: "" });
    f.emit("end", null);
    await startDictation(f.mod, "en", "", { onText: () => {}, onEnd: e => ends.push(e) });
    f.emit("error", { error: "audio-capture", message: "" });
    f.emit("end", null);
    expect(ends).toEqual([undefined, { kind: "unavailable", detail: "language-not-supported" }, { kind: "failed", detail: "audio-capture" }]);
  });
});

describe("speakText", () => {
  it("stops an earlier reading, speaks in the app language and reports the end", async () => {
    const spoken: Array<{ text: string; language: string; onDone?: () => void }> = [];
    const mod = { speak: vi.fn((text: string, o: { language: string; onDone?: () => void }) => { spoken.push({ text, ...o }); }), stop: vi.fn(async () => {}) };
    const done = vi.fn();
    expect(await speakText(mod, "**Merhaba**", "tr", done)).toBe(true);
    expect(mod.stop).toHaveBeenCalledTimes(1);
    expect(spoken[0]).toMatchObject({ text: "Merhaba", language: "tr-TR" });
    spoken[0].onDone?.();
    expect(done).toHaveBeenCalled();
    expect(await speakText(mod, "```\nonly code\n```", "tr")).toBe(false);
  });
});

describe("native permission texts", () => {
  const app = JSON.parse(readFileSync(join(process.cwd(), "app.json"), "utf8")).expo;
  it("explain the microphone and speech recognition in all fourteen languages", () => {
    expect(Object.keys(app.locales).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const locale of SUPPORTED_LOCALES) {
      const file = JSON.parse(readFileSync(join(process.cwd(), app.locales[locale]), "utf8"));
      for (const key of ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription"]) {
        expect(file.ios[key], `${locale}:${key}`).toMatch(/Braavolabs/);
        expect(file.ios[key].length, `${locale}:${key}`).toBeGreaterThan(15);
      }
    }
    const plugin = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-speech-recognition");
    expect(plugin[1].microphonePermission).toBe(JSON.parse(readFileSync(join(process.cwd(), "native-locales/en.json"), "utf8")).ios.NSMicrophoneUsageDescription);
  });

  it("declares the Android microphone for dictation and never blocks it", () => {
    expect(app.android.permissions).toContain("android.permission.RECORD_AUDIO");
    expect(app.android.blockedPermissions).not.toContain("android.permission.RECORD_AUDIO");
  });
});

describe("SOH-02 isolated hands-free reply", () => {
  async function setup(options: { granted?: boolean; onDevice?: boolean; available?: boolean } = {}) {
    const { createVoiceTurn } = await import("./voiceTurn");
    const input = fakeRecognition(options);
    let current = true;
    const draft = vi.fn();
    const speech = { stop: vi.fn(), speak: vi.fn<SpeechModule["speak"]>() };
    const turn = createVoiceTurn(input.mod, speech, () => current, draft);
    return { ...input, speech, draft, turn, leave: () => { current = false; } };
  }

  it("requires consent, reads once, then returns only a finalized local draft", async () => {
    const f = await setup();
    await f.turn.start("Answer", "tr", false);
    expect(f.raw.requestPermissionsAsync).not.toHaveBeenCalled();
    await f.turn.start("Answer", "tr", true);
    expect(f.raw.start).not.toHaveBeenCalled();
    const reading = f.speech.speak.mock.calls[0][1];
    reading.onDone!();
    reading.onDone!();
    expect(f.raw.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      requiresOnDeviceRecognition: true, continuous: false, lang: "tr-TR",
    }));
    f.emit("result", { isFinal: false, results: [{ transcript: "partial" }] });
    expect(f.draft).not.toHaveBeenCalled();
    f.emit("result", { isFinal: true, results: [{ transcript: "draft" }] });
    f.emit("end", null);
    f.emit("end", null);
    expect(f.draft).toHaveBeenCalledExactlyOnceWith("draft");
    expect(f.listeners.result).toHaveLength(0);
    await f.turn.start("Again", "tr", true);
    expect(f.speech.speak).toHaveBeenCalledOnce();
  });

  it.each([{ granted: false }, { onDevice: false }, { available: false }])("fails closed for %j", async options => {
    const f = await setup(options);
    await f.turn.start("Answer", "en", true);
    expect(f.speech.speak).not.toHaveBeenCalled();
    expect(f.raw.start).not.toHaveBeenCalled();
  });

  it("retires pending permission on cancellation", async () => {
    const f = await setup();
    const pending = f.turn.start("Answer", "en", true);
    f.turn.cancel();
    await pending;
    expect(f.speech.speak).not.toHaveBeenCalled();
  });

  it.each(["cancel", "error", "stopped", "leave"])("never listens after playback %s", async reason => {
    const f = await setup();
    await f.turn.start("Answer", "en", true);
    const reading = f.speech.speak.mock.calls[0][1];
    if (reason === "cancel") f.turn.cancel();
    if (reason === "error") reading.onError!();
    if (reason === "stopped") reading.onStopped!();
    if (reason === "leave") f.leave();
    reading.onDone!();
    expect(f.raw.start).not.toHaveBeenCalled();
  });

  it("waits for the native error end without aborting twice or closing the next turn", async () => {
    const { claimAudio } = await import("./audioOwner");
    const { createVoiceTurn } = await import("./voiceTurn");
    const f = await setup();
    await f.turn.start("First", "en", true);
    f.speech.speak.mock.calls[0][1].onDone!();
    f.emit("error", { error: "network" });
    f.turn.cancel();
    expect(f.raw.abort).not.toHaveBeenCalled();
    expect(claimAudio()).toBeNull();
    f.emit("end", null);
    const next = createVoiceTurn(f.mod, f.speech, () => true, f.draft);
    await next.start("Second", "en", true);
    f.speech.speak.mock.calls[1][1].onDone!();
    f.emit("result", { isFinal: true, results: [{ transcript: "second" }] });
    f.emit("end", null);
    expect(f.draft).toHaveBeenCalledExactlyOnceWith("second");
  });

  it.each(["cancel", "error", "timeout", "leave"])("drops final text on %s before end", async reason => {
    vi.useFakeTimers();
    try {
      const f = await setup();
      await f.turn.start("Answer", "en", true);
      f.speech.speak.mock.calls[0][1].onDone!();
      f.emit("result", { isFinal: true, results: [{ transcript: "private" }] });
      if (reason === "cancel") f.turn.cancel();
      if (reason === "error") f.emit("error", { error: "network" });
      if (reason === "timeout") vi.advanceTimersByTime(30000);
      if (reason === "leave") f.leave();
      f.emit("end", null);
      expect(f.draft).not.toHaveBeenCalled();
      expect(f.listeners.result).toHaveLength(0);
      expect(f.raw.abort).toHaveBeenCalledTimes(reason === "cancel" || reason === "timeout" ? 1 : 0);
    } finally { vi.useRealTimers(); }
  });
});

describe("SOH-02 exclusive audio", () => {
  it("cancels pending permissions and ignores queued callbacks after interruption", async () => {
    const f = fakeRecognition();
    const h = { onText: vi.fn(), onEnd: vi.fn() };
    const pending = new AbortController();
    const start = startDictation(f.mod, "en", "", h, pending.signal);
    pending.abort();
    expect((await start).started).toBe(false);
    expect(f.raw.start).not.toHaveBeenCalled();
    const active = new AbortController();
    await startDictation(f.mod, "en", "", h, active.signal);
    const late = f.listeners.result[0];
    active.abort();
    late({ results: [{ transcript: "private" }] });
    f.emit("end", null);
    expect(f.raw.abort).toHaveBeenCalledOnce();
    expect(h.onText).not.toHaveBeenCalled();
    expect(h.onEnd).not.toHaveBeenCalled();
  });
  it("cannot start playback after cancellation during stop", async () => {
    const speech = { speak: vi.fn(), stop: vi.fn(async () => {}) };
    const owner = new AbortController();
    const reading = speakText(speech, "hello", "en", vi.fn(), owner.signal);
    owner.abort();
    expect(await reading).toBe(false);
    expect(speech.speak).not.toHaveBeenCalled();
  });
  it("keeps #175 out of an occupied microphone and ignores obsolete releases", async () => {
    const { claimAudio } = await import("./audioOwner");
    const { createVoiceTurn } = await import("./voiceTurn");
    const f = fakeRecognition();
    const speaker = { speak: vi.fn(), stop: vi.fn() };
    const first = claimAudio()!;
    await createVoiceTurn(f.mod, speaker, () => true, vi.fn()).start("hello", "en", true);
    expect(f.raw.requestPermissionsAsync).not.toHaveBeenCalled();
    first.release();
    const second = claimAudio()!;
    first.release();
    expect(claimAudio()).toBeNull();
    second.release();
  });
});

describe("SOH-02 hands-free screen", () => {
  async function screen() {
    const { createHandsFree, HANDS_FREE } = await import("./handsFree");
    expect(HANDS_FREE).toBe(false);
    const f = fakeRecognition();
    let valid = true;
    const speaker = { speak: vi.fn<SpeechModule["speak"]>(), stop: vi.fn() };
    const draft = vi.fn(), update = vi.fn();
    const flow = createHandsFree(f.mod, speaker, () => valid, update, draft);
    return { f, speaker, draft, update, flow, leave: () => { valid = false; } };
  }
  it("requires a separate press after listening to transfer the draft once", async () => {
    const { f, speaker, draft, update, flow } = await screen();
    expect(f.raw.requestPermissionsAsync).not.toHaveBeenCalled();
    await flow.start("Answer", "tr");
    expect(update).toHaveBeenLastCalledWith({ stage: "reading" });
    speaker.speak.mock.calls[0][1].onDone!();
    expect(update).toHaveBeenLastCalledWith({ stage: "listening" });
    f.emit("result", { isFinal: true, results: [{ transcript: "local" }] });
    f.emit("end", null);
    expect(update).toHaveBeenLastCalledWith({ stage: "review", text: "local" });
    expect(draft).not.toHaveBeenCalled();
    flow.apply(); flow.apply();
    expect(draft).toHaveBeenCalledExactlyOnceWith("local");
  });
  it.each(["permission", "reading", "listening", "review", "owner"])("stops safely at %s", async stage => {
    const { f, speaker, draft, flow, leave } = await screen();
    const pending = flow.start("Answer", "en");
    if (stage === "permission") flow.stop();
    await pending;
    if (stage === "reading") flow.stop();
    speaker.speak.mock.calls[0]?.[1].onDone!();
    if (stage === "listening") flow.stop();
    f.emit("result", { isFinal: true, results: [{ transcript: "private" }] });
    f.emit("end", null);
    if (stage === "owner") leave(); else flow.stop();
    flow.apply();
    expect(draft).not.toHaveBeenCalled();
    if (stage === "permission") expect(speaker.speak).not.toHaveBeenCalled();
    if (stage === "reading") expect(speaker.stop).toHaveBeenCalledOnce();
    if (stage === "listening") expect(f.raw.abort).toHaveBeenCalledOnce();
  });
});
