import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

describe("useRevealAboveKeyboard", () => {
  const scrollTo = vi.fn();
  let hook: ReturnType<typeof useRevealAboveKeyboard>;
  const layout = (height: number, y = 0) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } }) as any;
  beforeEach(() => {
    ui.os = "android"; ui.visible = false; ui.input = {};
    scrollTo.mockReset();
    mountScreen(() => createElement(function Probe() { hook = useRevealAboveKeyboard(); return null; }));
    hook.scrollRef.current = { scrollTo } as any;
    hook.onScrollLayout(layout(600));
    hook.section.onLayout(layout(240, 180)); // Lower edge at 420.
  });

  it("shows the whole section when the keyboard makes the view shorter", () => {
    hook.section.onFocus();
    expect(scrollTo).not.toHaveBeenCalled();
    hook.onScrollLayout(layout(300));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 120, animated: true });
  });
  it("moves nothing for another field, a section that fits, or a closing keyboard", () => {
    hook.onScrollLayout(layout(300));
    hook.section.onFocus();
    hook.section.onBlur();
    hook.onScrollLayout(layout(290));
    hook.section.onFocus();
    hook.onScrollLayout(layout(600));
    hook.onScrollLayout(layout(450));
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it("moves at once when the keyboard is open already", () => {
    hook.onScrollLayout(layout(300));
    ui.visible = true;
    hook.section.onFocus();
    expect(scrollTo).toHaveBeenCalledOnce();
  });
  it("forgets a field that was removed without a blur", () => {
    hook.section.onFocus();
    ui.input = {}; // Another field has the focus now.
    hook.onScrollLayout(layout(300));
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it("does nothing on iOS", () => {
    ui.os = "ios";
    hook.section.onFocus();
    hook.onScrollLayout(layout(300));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
