import { beforeEach, expect, it, vi } from "vitest";

// The knob must stay inside its track and change sides with the value, in both reading directions.
const native = vi.hoisted(() => ({ isRTL: false, locale: "en" }));
vi.mock("react", async original => ({
  ...(await original<object>()), useEffect: () => undefined, useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("react-native", () => ({
  I18nManager: native, Platform: { OS: "ios" }, Pressable: "Pressable",
  Animated: { Value: class {
    constructor(private at: number) {}
    interpolate({ outputRange }: { outputRange: number[] }) { return outputRange[this.at]; }
  } },
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => undefined }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (key: string) => key, useLocale: () => native.locale }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));

type Box = { props: { style: { width: number; start: number; transform: { translateX: number }[] }; children: Box } };

/** Left edge of the knob, laid out like React Native: `start` is the right side in right-to-left. */
async function knobLeft(value: boolean) {
  const { Toggle } = await import("../components/Toggle");
  const track = (Toggle({ value, onValueChange: () => undefined }) as unknown as Box).props.children;
  const { style } = track.props.children.props;
  expect(style.start).toBe(0);
  return (native.isRTL ? track.props.style.width - style.width : 0) + style.transform[0].translateX;
}

beforeEach(() => { native.isRTL = false; });

it("left-to-right: off is left, on is right", async () => {
  expect([await knobLeft(false), await knobLeft(true)]).toEqual([2, 20]);
});

it("right-to-left: off is right, on is left, never outside the track", async () => {
  native.isRTL = true;
  expect([await knobLeft(false), await knobLeft(true)]).toEqual([20, 2]);
});
