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
    abort: vi.fn(),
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
