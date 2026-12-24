import { decodePairing } from "./pairingIntake";

export const PAIRING_SCAN = process.env.EXPO_PUBLIC_PAIRING_SCAN === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
type Port = {
  android: boolean;
  permission(): Promise<boolean>;
  subscribe(cb: (event: unknown) => void): { remove(): void };
  launch(): Promise<void>;
};
export type ScanStage = "prompt" | "camera" | "failed" | "closed";

// The system scanner emits globally, with no caller ID. Do not launch a
// replacement while an earlier native activity can still return an event.
let systemOwner: symbol | null = null;

export function createPairingScan(port: Port, owner: () => boolean, foreground: () => boolean,
  paste: (value: string) => void, show: (stage: ScanStage) => void) {
  const id = Symbol();
  let received = false;
  let started = false, closed = false, granted = false, returned = false;
  let opened = 0;
  const fresh = () => {
    const age = Date.now() - opened;
    return age >= 0 && age < 60_000;
  };
  let pending: string | null = null;
  let subscription: { remove(): void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function unsubscribe() {
    subscription?.remove();
    subscription = undefined;
  }

  // On Android the promise and global event can reach JS in either order.
  // Drain both even on cancellation so a late payload cannot enter a new visit.
  function drain() {
    if (systemOwner !== id || !returned || !received) return;
    systemOwner = null;
    unsubscribe();
  }

  function finish(stage: "closed" | "failed") {
    if (closed) return;
    closed = true;
    pending = null;
    clearTimeout(timer);
    if (systemOwner !== id || received) unsubscribe();
    show(stage);
  }

  function resume() {
    if (!started || closed) return;
    if (!owner() || !fresh()) return finish("closed");
    if (!foreground()) return;
    if (port.android && returned && pending) {
      const value = pending;
      finish("closed");
      paste(value);
    } else if (!port.android && granted) show("camera");
  }

  function frame(raw: unknown) {
    if (closed || !granted || port.android || !foreground()) return;
    if (!owner() || !fresh()) return finish("closed");
    const value = decodePairing(raw);
    finish(value ? "closed" : "failed");
    if (value) paste(value);
  }

  async function start() {
    if (started || closed) return;
    if (!owner() || !foreground()) return finish("closed");
    started = true;
    opened = Date.now();
    timer = setTimeout(() => finish("failed"), 60_000);
    show("prompt");
    try {
      if (!port.android) {
        granted = await port.permission();
        if (!granted) return finish("failed");
      } else {
        if (systemOwner) return finish("failed");
        systemOwner = id;
        try {
          subscription = port.subscribe(event => {
            if (received || systemOwner !== id) return;
            received = true;
            drain();
            if (closed || !owner() || !fresh()) return finish("closed");
            // Expo SDK 58 Android sends the numeric ML Kit QR format (256).
            const result = event as { type?: unknown; raw?: unknown } | null;
            if (result?.type !== 256 && result?.type !== "qr") return finish("failed");
            pending = decodePairing(result.raw);
            if (!pending) return finish("failed");
            resume();
          });
          await port.launch();
          returned = true;
          drain();
        } catch {
          received = returned = true;
          drain();
          return finish("failed");
        }
      }
      resume();
    } catch { finish("failed"); }
  }

  return { start, frame, resume, prompting: () => !closed && !granted, cancel: () => finish("closed"), fail: () => finish("failed") };
}
