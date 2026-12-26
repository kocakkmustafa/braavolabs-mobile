import { createElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

// The text box of both chats. Which words give the height is checked here; the height itself only a phone shows.
const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({ View: "View", Text: "Text", TextInput: "TextInput", Platform: platform }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { textPrimary: "ink", textFaint: "faint" } }) }));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GrowingTextInput } from "../components/GrowingTextInput";
import { mountScreen } from "./screenMount";

beforeEach(() => { platform.OS = "ios"; });
const open = (first: string) => {
  const now = { value: first };
  const screen = mountScreen(() => createElement(GrowingTextInput, { value: now.value, placeholder: "Ask", accessibilityLabel: "Ask" }));
  return { now, find: (type: string) => screen.all().find(n => n.type === type), copy: () => screen.texts()[0] };
};

it.each(["ios", "android"])("the box shows the words and keeps its limit (%s)", os => {
  platform.OS = os;
  const { find } = open("two words");
  const input = find("TextInput")!.props;
  expect([input.value, input.multiline, input.accessibilityLabel]).toEqual(["two words", true, "Ask"]);
  expect((os === "ios" ? find("View")! : find("TextInput")!).props.style).toMatchObject({ flex: 1, maxHeight: 110 });
});

it("on the iPhone words the app puts in give the height at once", () => {
  const { now, find, copy } = open("");
  expect(copy()).toBe("Ask\u200b");
  now.value = "a question given back that needs two lines\n";
  expect(copy()).toBe("a question given back that needs two lines\n\u200b");
  const { fontFamily, fontSize, paddingVertical, opacity } = find("Text")!.props.style;
  expect(opacity).toBe(0);
  // The same letters and the same room, or the height would be another one.
  expect(find("TextInput")!.props.style).toMatchObject({ fontFamily, fontSize, paddingVertical, position: "absolute", top: 0, bottom: 0 });
  // Both follow the text size of the phone, without a limit of their own.
  for (const type of ["Text", "TextInput"]) expect(Object.keys(find(type)!.props).filter(k => /FontS|numberOfLines/.test(k))).toEqual([]);
});

it("a screen reader meets the words once", () => {
  expect(open("words").find("Text")!.props).toMatchObject({ accessible: false, accessibilityElementsHidden: true, pointerEvents: "none" });
});

it("Android measures its own box and needs no copy", () => {
  platform.OS = "android";
  expect(open("words").find("Text")).toBeUndefined();
});

it.each(["app/chat/index.tsx", "app/companion/chat/[id].tsx"])("%s uses it", file => {
  const source = readFileSync(join(__dirname, "..", file), "utf8");
  expect(source).toContain("<GrowingTextInput");
  expect(source).not.toContain("<TextInput");
});
