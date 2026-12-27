import { readFileSync } from "node:fs";
import type { AlertButton, AlertOptions } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertsInTurn } from "./alertQueue";

type Window = { title: string; message?: string; buttons: AlertButton[]; options?: AlertOptions };

/** The phone's own alert, as React Native has it: Android holds ONE window, iOS stacks them, and what comes while the app is away appears on neither. */
function phone(os: "android" | "ios") {
  const listeners: ((state: string) => void)[] = [];
  const app = { currentState: "active", addEventListener: (_: "change", fn: (state: string) => void) => listeners.push(fn) };
  const windows: Window[] = [], raised: (string | undefined)[] = [];
  let owner: string | null = "person-a", ownerChanged = () => {};
  let paused = false; // the activity itself, a moment ahead of what JavaScript knows
  const raise = vi.fn((title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) => {
    raised.push(message);
    if (paused) return;
    if (os === "android") windows.pop()?.options?.onDismiss?.();
    windows.push({ title, message, buttons: buttons ?? [], options });
  });
  const alert = alertsInTurn(raise, { android: os === "android", app, owner: () => owner, onOwner: fn => { ownerChanged = fn; } });
  const state = (to: string) => { app.currentState = to; listeners.forEach(fn => fn(to)); };
  return {
    alert, raise, raised, windows,
    shown: () => windows.at(-1)?.message,
    press: (at = 0) => windows.pop()!.buttons[at]!.onPress!(),
    back: () => windows.pop()!.options!.onDismiss!(),
    signIn: (who: string | null) => { owner = who; ownerChanged(); },
    pause: () => { paused = true; },
    leave: (how = "background") => { paused = true; state(how); },
    /** The system ends the activity while the app is away. */
    destroy: () => windows.pop()?.options?.onDismiss?.(),
    come: () => { paused = false; state("active"); },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe.each(["android", "ios"] as const)("alerts in turn on %s", os => {
  it("raises the next alert only after the last was closed: each once, in order", () => {
    const p = phone(os);
    for (const words of ["first", "second", "third"]) p.alert("Chat", words);
    expect(p.raised).toEqual(["first"]);
    p.press();
    expect(p.raised).toEqual(["first", "second"]);
    vi.advanceTimersByTime(60_000);
    expect(p.shown()).toBe("second");
    p.press();
    p.press();
    expect(p.raised).toEqual(["first", "second", "third"]);
    expect(p.windows).toEqual([]);
    p.alert("Chat", "later");
    expect(p.shown()).toBe("later");
  });

  it("the back button or a touch outside counts as closed", () => {
    const p = phone(os);
    const dismissed = vi.fn();
    p.alert("Question", "one", [{ text: "No" }], { cancelable: true, onDismiss: dismissed });
    p.alert("Chat", "two");
    p.back();
    expect(dismissed).toHaveBeenCalledOnce();
    expect(p.shown()).toBe("two");
  });

  it("the same words twice are two notices", () => {
    const p = phone(os);
    p.alert("Chat", "go");
    p.alert("Chat", "go");
    p.press();
    expect(p.shown()).toBe("go");
    expect(p.raised).toEqual(["go", "go"]);
  });

  it("a button does its own work first; what that raises stands behind what already waits", () => {
    const p = phone(os);
    const sent = vi.fn(() => p.alert("Error", "not sent"));
    p.alert("Stop?", "question", [{ text: "Cancel", style: "cancel" }, { text: "Stop", style: "destructive", onPress: sent }]);
    p.alert("Chat", "lost words");
    expect(p.windows[0]!.buttons.map(({ text, style }) => [text, style])).toEqual([["Cancel", "cancel"], ["Stop", "destructive"]]);
    p.press(1);
    expect(sent).toHaveBeenCalledOnce();
    expect(p.shown()).toBe("lost words");
    p.press();
    expect(p.shown()).toBe("not sent");
  });

  it("a button that throws does not hold the others back", () => {
    const p = phone(os);
    p.alert("Stop?", "question", [{ text: "Stop", onPress: () => { throw new Error("synthetic"); } }]);
    p.alert("Chat", "lost words");
    expect(() => p.press()).toThrow("synthetic");
    expect(p.shown()).toBe("lost words");
  });

  it("an alert the phone refuses to raise does not hold the others back", () => {
    const p = phone(os);
    p.raise.mockImplementationOnce(() => { throw new Error("synthetic"); });
    expect(() => p.alert("Chat", "one")).toThrow("synthetic");
    p.alert("Chat", "two");
    expect(p.shown()).toBe("two");
  });

  it("an alert without buttons keeps the system's own OK", () => {
    const p = phone(os);
    p.alert("Chat", "one");
    expect(p.windows[0]!.buttons).toHaveLength(1);
    expect(p.windows[0]!.buttons[0]).not.toHaveProperty("text");
  });

  it("waiting words are never shown to another person; the same person still gets them", () => {
    const p = phone(os);
    const declined = vi.fn();
    for (const words of ["open", "private"]) p.alert("Chat", words);
    p.alert("Run in the cloud?", "question", [{ text: "Run" }], { onDismiss: declined });
    p.signIn("person-b");
    p.alert("Error", "for B");
    p.press();
    expect(p.raised).toEqual(["open", "for B"]);
    expect(declined).toHaveBeenCalledOnce(); // whoever waits for the answer is let go
  });

  it("a sign-in that ended by itself: notices wait for their person, questions are let go, others pass", () => {
    const p = phone(os);
    const declined = vi.fn();
    for (const words of ["open", "private"]) p.alert("Chat", words);
    p.alert("Run in the cloud?", "question", [{ text: "Run" }], { onDismiss: declined });
    p.signIn(null);
    p.press();
    expect(p.windows).toEqual([]);
    expect(declined).toHaveBeenCalledOnce();
    p.alert("Error", "wrong password");
    expect(p.shown()).toBe("wrong password");
    p.press();
    p.signIn("person-a");
    expect(p.shown()).toBe("private");
  });

  it.each(["background", "inactive"])("raised while the app is %s, it waits for the return, where the phone would drop it", how => {
    const p = phone(os);
    p.leave(how);
    p.alert("Chat", "one");
    p.alert("Chat", "two");
    expect(p.raised).toEqual([]);
    p.come();
    expect(p.shown()).toBe("one");
    p.press();
    expect(p.shown()).toBe("two");
  });

  it("an alert that is open stands there once after leaving and returning", () => {
    const p = phone(os);
    p.alert("Chat", "one");
    p.alert("Chat", "two");
    p.leave();
    p.come();
    expect(p.windows.map(w => w.message)).toEqual(["one"]);
    p.press();
    expect(p.windows.map(w => w.message)).toEqual(["two"]);
  });
});

describe("Android, the app in the background", () => {
  it("a window the system took down with the activity was not closed by the person: it comes again", () => {
    const p = phone("android");
    const dismissed = vi.fn();
    p.alert("Chat", "one", undefined, { onDismiss: dismissed });
    p.alert("Chat", "two");
    p.leave();
    p.destroy();
    expect(p.raised).toEqual(["one"]);
    p.come();
    expect(p.shown()).toBe("one");
    expect(dismissed).not.toHaveBeenCalled();
    p.press();
    expect(p.shown()).toBe("two");
  });

  it("a sign-in that ended while the app was away leaves the open question its buttons, and nothing comes twice", () => {
    const p = phone("android");
    const yes = vi.fn(), dismissed = vi.fn();
    p.alert("Stop?", "question", [{ text: "Stop", onPress: yes }], { onDismiss: dismissed });
    p.leave();
    p.signIn(null);
    p.come();
    expect(p.windows.map(w => w.message)).toEqual(["question"]);
    p.press();
    expect(yes).toHaveBeenCalledOnce();
    expect(dismissed).not.toHaveBeenCalled();
    p.signIn("person-a");
    expect(p.windows).toEqual([]);
  });

  it("an alert dropped in the moment the app goes away comes on the return and holds nothing up", () => {
    const p = phone("android");
    p.pause(); // JavaScript has not heard of it yet
    p.alert("Chat", "one");
    p.alert("Chat", "two");
    vi.advanceTimersByTime(60_000);
    p.leave();
    p.come();
    expect(p.windows.map(w => w.message)).toEqual(["one"]);
    p.press();
    expect(p.shown()).toBe("two");
  });
});

it("the root layout puts every alert of the app through the queue, before a screen draws", async () => {
  const native = vi.fn();
  const Alert = { alert: native };
  vi.doMock("react-native", () => ({ Alert, AppState: { currentState: "active", addEventListener: vi.fn() }, Platform: { OS: "android" } }));
  vi.doMock("./store", () => ({ getAuthSessionSnapshot: () => ({ userId: "person-a" }), useAppStore: { subscribe: vi.fn() } }));
  await import("./installAlertQueue");
  Alert.alert("Chat", "one");
  Alert.alert("Chat", "two");
  expect(native).toHaveBeenCalledOnce();
  native.mock.calls[0]![2][0].onPress();
  expect(native.mock.calls.map(c => c[1])).toEqual(["one", "two"]);
  expect(readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8")).toContain('import "../lib/installAlertQueue";');
});
