import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Android window is edge-to-edge (target SDK 36), so adjustResize no longer makes it shorter for the keyboard: a
// KeyboardAvoidingView without a behavior does nothing there. Source and logic only; the look itself needs a device.
const ui = vi.hoisted(() => ({ os: "android", visible: false, input: undefined as object | undefined }));
vi.mock("react-native", () => ({ Platform: { get OS() { return ui.os; } }, Keyboard: { isVisible: () => ui.visible },
  TextInput: { State: { currentlyFocusedInput: () => ui.input } } }));

import { mountScreen } from "./screenMount";
import { useRevealAboveKeyboard } from "./useRevealAboveKeyboard";

const sources = ["app", "components"].flatMap(dir => (readdirSync(dir, { recursive: true }) as string[])
  .filter(f => f.endsWith(".tsx")).map(f => `${dir}/${f}`));

it("every KeyboardAvoidingView has a behavior on Android too", () => {
  const tags = sources.flatMap(f => (readFileSync(f, "utf8").match(/<KeyboardAvoidingView[\s\S]*?>\n/g) ?? []).map(tag => ({ f, tag })));
  expect(tags.length).toBeGreaterThanOrEqual(10);
  for (const { f, tag } of tags) {
    expect(tag, f).toMatch(/behavior=/);
    expect(tag, f).not.toMatch(/undefined/);
  }
});

it("the workflow page avoids the keyboard on Android only", () => {
  const src = readFileSync("app/workflows/[id].tsx", "utf8");
  expect(src).toMatch(/<KeyboardAvoidingView [^\n]*behavior="padding" enabled=\{Platform\.OS === "android"\}>/);
  expect(src).toMatch(/<View \{\.\.\.digestSection\}>\s*<DigestCard/);
});

const WIRED = /<ScrollView\s+\{\.\.\.(form|digest)Scroll\}/;
it("the workflow page's scroll view is the one that moves", () => {
  expect(readFileSync("app/workflows/[id].tsx", "utf8")).toMatch(WIRED);
});
it("the company page keeps the new limit and its button above the keyboard, on both systems", () => {
  const src = readFileSync("app/companies/[id].tsx", "utf8");
  expect(src).toMatch(/<KeyboardAvoidingView [^\n]*behavior="padding" enabled=\{Platform\.OS === "android"\}>\s*<ScrollView\s+\{\.\.\.limitScroll\}\s+automaticallyAdjustKeyboardInsets\s+keyboardShouldPersistTaps="handled"/);
  expect(src).toMatch(/<View \{\.\.\.limitSection\}>\s*<LimitRaiseSection/);
});
it("sign-in and registration keep their button with the focused field", () => {
  for (const f of ["app/(auth)/login.tsx", "app/(auth)/register.tsx"]) {
    const src = readFileSync(f, "utf8");
    expect(src, f).toMatch(WIRED);
    const form = src.slice(src.indexOf("{...formSection}"), src.indexOf("<AiDisclosureLink"));
    expect(form, f).toMatch(/<Input[\s\S]*onPress=\{handleSubmit\}/);
  }
});

/**
 * Android's side of it, as read in ReactScrollView.kt, MountItemDispatcher.kt and AOSP ScrollView.java: a view command runs
 * before the new height is mounted; mounting it starts ScrollView's own scroll to the focused field; both write a position
 * per frame for 250 ms, the animator of a command first and the ScrollView's own scroller, at drawing, after it.
 */
function androidScroll(content: number, fieldBottom: number) {
  type Run = { from: number; to: number; at: number };
  let height = 600, y = 0, command: Run | undefined, own: Run | undefined;
  const clamp = (v: number) => Math.max(0, Math.min(v, content - height));
  const step = (run: Run | undefined) => {
    if (!run) return undefined;
    y = clamp(run.from + (run.to - run.from) * Math.min(1, (Date.now() - run.at) / 250));
    return Date.now() - run.at >= 250 ? undefined : run;
  };
  return {
    y: () => y,
    scrollTo: ({ y: to }: { y: number }) => { command = { from: y, to, at: Date.now() }; },
    mount(next: number) {
      height = next;
      own = { from: y, to: clamp(Math.max(y, fieldBottom - height)), at: Date.now() };
    },
    run(ms: number) {
      for (let passed = 0; passed < ms; passed += 16) { vi.advanceTimersByTime(16); command = step(command); own = step(own); }
    },
  };
}

describe("useRevealAboveKeyboard", () => {
  const section = {};
  let hook: ReturnType<typeof useRevealAboveKeyboard>, screen: ReturnType<typeof mountScreen>;
  let native: ReturnType<typeof androidScroll>, scrollTo: ReturnType<typeof vi.fn>;
  const layout = (height: number, y = 0) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } }) as any;
  /** A field at `top` in the content; the section starts at 180 and the field is measured against it. */
  const input = (top: number) => ({ measureLayout: (to: unknown, done: (x: number, y: number) => void) => { expect(to).toBe(section); done(0, top - 180); } });
  /** The order on the device: JS hears of the new height, its commands run, the height is mounted. */
  const resize = (height: number) => { hook.scroll.onLayout(layout(height)); native.run(16); native.mount(height); };
  beforeEach(() => {
    vi.useFakeTimers();
    ui.os = "android"; ui.visible = false; ui.input = input(300); // The field: 300 to 340.
    native = androidScroll(900, 340);
    scrollTo = vi.fn(native.scrollTo);
    screen = mountScreen(() => createElement(function Probe() { hook = useRevealAboveKeyboard(); return null; }));
    hook.scroll.ref.current = { scrollTo } as any;
    hook.section.ref.current = section as any;
    hook.scroll.onLayout(layout(600));
    hook.section.onLayout(layout(240, 180)); // Lower edge at 420.
  });
  afterEach(() => { screen.unmount(); vi.useRealTimers(); });

  it("the model: a scroll sent at once loses against Android's own, the field ends at the keyboard (as seen on the emulator)", () => {
    native.scrollTo({ y: 120 });
    native.run(16);
    native.mount(300);
    native.run(1000);
    expect(native.y()).toBe(340 - 300);
  });
  it("shows the whole section when the keyboard makes the view shorter", () => {
    hook.section.onFocus();
    native.run(200); // The keyboard comes after the focus.
    resize(300);
    native.run(1000);
    expect(native.y()).toBe(420 - 300);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 120, animated: true });
  });
  it("still ends right when the height is mounted late", () => {
    hook.section.onFocus();
    hook.scroll.onLayout(layout(300));
    native.run(250);
    native.mount(300);
    native.run(1000);
    expect(native.y()).toBe(120);
  });
  it("a keyboard that grows in steps moves the page once, to the last height", () => {
    hook.section.onFocus();
    resize(320);
    native.run(100);
    resize(300);
    native.run(1000);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 120, animated: true });
    expect(native.y()).toBe(120);
  });
  it("never moves the field itself out of the upper edge", () => {
    ui.input = input(190);
    hook.section.onLayout(layout(500, 180)); // Lower edge at 680: taller than the room.
    hook.section.onFocus();
    resize(300);
    native.run(1000);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 190 - 24, animated: true });
  });
  it("moves nothing for another field, a section that fits, or a closing keyboard", () => {
    hook.scroll.onLayout(layout(300));
    hook.section.onFocus();
    hook.section.onBlur();
    hook.scroll.onLayout(layout(290));
    native.run(1000);
    hook.section.onFocus();
    hook.scroll.onLayout(layout(600));
    hook.scroll.onLayout(layout(450));
    native.run(1000);
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it("moves when the keyboard is open already", () => {
    hook.scroll.onLayout(layout(300));
    ui.visible = true;
    hook.section.onFocus();
    native.run(1000);
    expect(scrollTo).toHaveBeenCalledOnce();
  });
  it.each(["blur", "a closing keyboard", "leaving the page", "scrolling by hand"])("a waiting move is dropped by %s", how => {
    hook.section.onFocus();
    resize(300);
    if (how === "blur") hook.section.onBlur();
    else if (how === "a closing keyboard") hook.scroll.onLayout(layout(400));
    else if (how === "scrolling by hand") hook.scroll.onScrollBeginDrag();
    else screen.unmount();
    native.run(1000);
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it("a keyboard that gets a little shorter while it opens does not stop the move", () => {
    hook.section.onFocus();
    ui.visible = true;
    resize(300);
    native.run(100);
    resize(320);
    native.run(1000);
    expect(native.y()).toBe(420 - 320);
  });
  it("a message that makes the section longer is shown with the button, with the keyboard open only", () => {
    hook.section.onFocus();
    hook.section.onLayout(layout(250, 180));
    native.run(1000);
    expect(scrollTo).not.toHaveBeenCalled();
    ui.visible = true;
    resize(300);
    native.run(1000);
    hook.section.onLayout(layout(280, 180)); // Lower edge at 460.
    native.run(1000);
    expect(native.y()).toBe(460 - 300);
  });
  it("forgets a field that was removed without a blur", () => {
    hook.section.onFocus();
    ui.input = input(0); // Another field has the focus now.
    resize(300);
    native.run(1000);
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it("does nothing on iOS", () => {
    ui.os = "ios";
    hook.section.onFocus();
    resize(300);
    native.run(1000);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

// A look on Android, 2026-12-25: the window keeps its size there, so a field low on the page lay behind the keyboard.
it.each([
  "app/settings/automation/[id].tsx", "app/settings/index.tsx", "app/settings/models-per-app.tsx", "app/settings/delete-account.tsx",
  "app/settings/telegram.tsx", "app/(tabs)/index.tsx", "app/(tabs)/companies.tsx",
])("%s keeps its text fields above the keyboard on both systems", file => {
  const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const [, scroll] = src.match(/<KeyboardAvoidingView [^\n]*behavior="padding" enabled=\{Platform\.OS === "android"\}>\s*(<ScrollView[\s\S]*?)(?:contentContainerStyle|style=)/) ?? [];
  expect(scroll).toContain("automaticallyAdjustKeyboardInsets");
  expect(scroll).toContain('keyboardShouldPersistTaps="handled"');
});

it("the automation page keeps the question's button above the keyboard with its field", () => {
  const src = readFileSync("app/settings/automation/[id].tsx", "utf8");
  expect(src).toMatch(/<ScrollView \{\.\.\.scroll\}/);
  expect(src).toMatch(/<View \{\.\.\.section\}>\s*<ControlCard/);
});
