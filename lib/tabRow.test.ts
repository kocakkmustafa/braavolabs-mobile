import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
const size = vi.hoisted(() => ({ width: 402, fontScale: 1 }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", Text: "Text", View: "View", useWindowDimensions: () => size,
  Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn(async () => {}) }));
vi.mock("./useTheme", async () => {
  const { getPalette } = await import("./palette");
  return { useTheme: () => ({ colors: getPalette("light") }) };
});
import { SegmentedTabs } from "../components/SegmentedTabs";
import { SUPPORTED_LOCALES, setLocale, t, type Locale } from "./i18n";
import { tabTextWidth } from "./tabRow";

const BUCKETS = ["working", "needs_approval", "done", "stuck"] as const;
const WIDTHS = [320, 360, 375, 390, 402, 430];
/**
 * Longest word of each tab name in parts of the font size, [as written, in capitals], measured with CoreText in
 * Geist SemiBold (the scripts it lacks: in the font macOS puts in its place). Not from the plan's own table.
 */
const MEASURED: Record<Locale, [number, number][]> = {
  en: [[3.98, 4.79], [4.17, 5.24], [2.49, 2.83], [2.85, 3.3]],
  tr: [[4.18, 5.19], [3.87, 4.8], [1.95, 2.39], [3.09, 3.69]],
  "es-419": [[2.68, 3.54], [5.37, 6.62], [3.05, 3.5], [4.54, 5.29]],
  de: [[2.56, 3.15], [4.18, 4.86], [3.76, 4.72], [2.9, 3.42]],
  fr: [[2.68, 3.54], [4.88, 6.09], [3.8, 4.37], [3.36, 4.08]],
  ar: [[2.71, 2.71], [2.98, 2.98], [0.85, 0.85], [2.32, 2.32]],
  hi: [[1.4, 1.4], [2.33, 2.33], [1.29, 1.29], [2.35, 2.35]],
  id: [[3.97, 5.27], [5.75, 7.21], [3.52, 4.06], [3.02, 3.48]],
  it: [[2.68, 3.6], [4.84, 5.95], [2.47, 3.03], [4.26, 5.34]],
  ja: [[3, 3], [4, 4], [2, 2], [3, 3]],
  ko: [[1.73, 1.73], [1.73, 1.73], [1.73, 1.73], [1.73, 1.73]],
  pl: [[2.21, 2.64], [6.71, 7.78], [3.7, 4.29], [6.35, 7.49]],
  "pt-BR": [[5.39, 6.28], [5.84, 7], [4.82, 5.95], [3.8, 4.59]],
  "zh-Hans": [[3, 3], [3, 3], [3, 3], [2, 2]],
};

type El = ReactElement<Record<string, any>>;
const all = (value: any): El[] => Array.isArray(value) ? value.flatMap(all) : value?.props ? [value, ...all(value.props.children)] : [];

/** The real component with the real words. A tab may only grow, so the widths at the start decide the lines and whether the row runs over. */
function look(locale: Locale, width: number, fontScale = 1, count = 888) {
  setLocale(locale, { persist: false });
  Object.assign(size, { width, fontScale });
  const row = SegmentedTabs({
    value: "stuck", onChange: vi.fn(),
    options: BUCKETS.map(b => ({ value: b, label: t(`inbox.bucket.${b}`), count: b === "needs_approval" ? count : undefined })),
  }) as El;
  const { gap, padding, marginHorizontal, flexWrap } = row.props.style;
  const room = width - 2 * (padding + marginHorizontal);
  const tabs = all(row).filter(el => el.type === "Pressable").map((tab, i) => {
    const inner = all(tab).find(el => el.props.style?.minHeight >= 44)!, texts = all(tab).filter(el => el.type === "Text"), name = texts[0]!.props.style;
    const caps = name.textTransform === "uppercase";
    const letters = Math.max(...t(`inbox.bucket.${BUCKETS[i]}`).split(/\s+/).map(word => word.length));
    const word = (MEASURED[locale][i]![caps ? 1 : 0] * name.fontSize + (caps ? letters * name.letterSpacing : 0)) * fontScale;
    const badge = texts[1] ? Math.max(18, String(texts[1].props.children).length * 6.8 * fontScale + 10) : 0;
    const content = !badge ? word : inner.props.style.flexDirection === "row" && !inner.props.style.flexWrap ? word + inner.props.style.gap + badge : Math.max(word, badge);
    return { tab, inner, texts, minWidth: tab.props.style.minWidth as number, basis: (tab.props.style.flexBasis ?? 0) as number, shrink: tab.props.style.flexShrink, need: content + 2 * inner.props.style.paddingHorizontal };
  });
  const lines: number[] = [];
  let used = Infinity;
  for (const { minWidth, basis } of tabs) {
    const own = Math.max(minWidth, basis);
    if (flexWrap === "wrap" && used + gap + own > room) { lines.push(1); used = own; }
    else if (!lines.length) { lines.push(1); used = own; }
    else { lines[lines.length - 1]!++; used += gap + own; }
  }
  const start = tabs.reduce((sum, { minWidth, basis }) => sum + Math.max(minWidth, basis), 0) + gap * (tabs.length - 1);
  return { tabs, lines, room, start };
}

afterEach(() => setLocale("en", { persist: false }));

describe.each(SUPPORTED_LOCALES)("tabs of the approval queue, %s", locale => {
  it.each(WIDTHS)("stand on one line at %s points, with a number of three digits and no cut word", width => {
    for (const count of [0, 8, 88, 888]) {
      const { tabs, lines, room, start } = look(locale, width, 1, count);
      expect(lines).toEqual([4]);
      expect(start).toBeLessThanOrEqual(room);
      for (const { minWidth, need, shrink } of tabs) {
        expect(minWidth).toBeGreaterThanOrEqual(need);
        expect(shrink).toBe(0);
      }
    }
  });

  it.each([1.12, 1.35, 1.64, 2, 2.35, 3.12, 3.571])("have a planned form at text size %s: one line, two and two, or one below the other", fontScale => {
    for (const width of WIDTHS) {
      const { tabs, lines, room, start } = look(locale, width, fontScale);
      expect([[4], [2, 2], [1, 1, 1, 1]]).toContainEqual(lines);
      if (lines.length === 1) expect(start).toBeLessThanOrEqual(room);
      for (const { minWidth, need } of tabs) {
        expect(minWidth).toBeGreaterThanOrEqual(need);
        expect(minWidth).toBeLessThanOrEqual(room);
      }
    }
  });

  it("keep height, name, number, label and the chosen state", () => {
    for (const fontScale of [1, 3.571]) {
      const { tabs } = look(locale, 320, fontScale);
      expect(tabs.map(({ tab }) => [tab.props.accessibilityRole, tab.props.accessibilityLabel, tab.props.accessibilityState.selected]))
        .toEqual(BUCKETS.map(b => ["tab", t(`inbox.bucket.${b}`), b === "stuck"]));
      expect(tabs.map(({ texts }) => texts.map(text => text.props.children)))
        .toEqual(BUCKETS.map(b => b === "needs_approval" ? [t(`inbox.bucket.${b}`), 888] : [t(`inbox.bucket.${b}`)]));
      for (const { inner, texts } of tabs) {
        expect(inner.props.style.minHeight).toBeGreaterThanOrEqual(44);
        expect(texts[0]!.props.numberOfLines).toBeUndefined();
      }
    }
  });

  it("the plan never takes a word for narrower than it is", () => {
    look(locale, 402);
    BUCKETS.forEach((b, i) => {
      const widest = (caps: boolean) => Math.max(...t(`inbox.bucket.${b}`).split(/\s+/).map(word => tabTextWidth(word, caps, 1)));
      expect(widest(false)).toBeGreaterThanOrEqual(MEASURED[locale][i]![0]);
      expect(widest(true)).toBeGreaterThanOrEqual(MEASURED[locale][i]![1]);
    });
  });
});

it("gives usable sizes before the window has a width", () => {
  const { tabs } = look("pl", 0, 3.571);
  for (const { minWidth, texts } of tabs) {
    expect(minWidth).toBeGreaterThan(0);
    expect(texts[0]!.props.style.fontSize).toBeGreaterThan(0);
  }
});

it("keeps the capitals and the number beside the name on the usual iPhones in English and Turkish", () => {
  for (const locale of ["en", "tr"] as const) for (const width of [390, 402, 430]) {
    const { tabs } = look(locale, width, 1, 12);
    expect(tabs[1]!.texts[0]!.props.style).toMatchObject({ fontSize: 12, textTransform: "uppercase" });
    expect(tabs[1]!.inner.props.style.flexDirection).toBe("row");
  }
});
