/**
 * The plan of a row of tabs with names of any language: all on one line, or, when large text leaves no room, a planned
 * second form (two and two, or one below the other). A name breaks between its words, never inside one.
 */
export interface TabRowPlan {
  /** 0: all on one line. 2 or 1: that many beside each other. */
  columns: 0 | 1 | 2;
  caps: boolean;
  fontSize: number;
  /** Left and right inside a tab. */
  side: number;
  /** The number stands beside the name; else below it. */
  beside: boolean;
  /** Every tab begins at its smallest width and only grows: Yoga ends shrinking too early and the row would run over. */
  tabs: { minWidth: number; grow: number }[];
}

export const TAB_GAP = 4;
export const TAB_LETTER_SPACING = 0.4;
const COUNT_GAP = 6;
/** Tried in this order; the first one with room for every longest word wins. */
const LINE_STEPS = [
  { caps: true, fontSize: 12, side: 10, beside: true },
  { caps: true, fontSize: 12, side: 6, beside: true },
  { caps: false, fontSize: 12, side: 8, beside: true },
  { caps: false, fontSize: 12, side: 5, beside: true },
  { caps: false, fontSize: 12, side: 8, beside: false },
  { caps: false, fontSize: 12, side: 5, beside: false },
  { caps: false, fontSize: 11, side: 3, beside: true },
  { caps: false, fontSize: 11, side: 3, beside: false },
];
const LARGE = { caps: false, fontSize: 12, side: 10, beside: false };
const LARGE_STEPS = [{ ...LARGE, caps: true, beside: true }, { ...LARGE, caps: true }, { ...LARGE, beside: true }, LARGE];

/** Width of a character in parts of the font size: Geist SemiBold rounded up, other scripts by the system fonts. */
function em(char: string): number {
  const code = char.codePointAt(0)!;
  if (code >= 0x1100) return 1; // Chinese, Japanese, Korean
  if (code >= 0x0900) return (code >= 0x093a && code <= 0x094f) || code <= 0x0903 ? 0.35 : 0.8; // Devanagari: signs, letters
  if (code >= 0x0590) return 0.55; // Arabic
  if ("iıjlI ".includes(char)) return 0.31;
  if ("frt".includes(char)) return 0.44;
  if ("acesvyz".includes(char)) return 0.6;
  if ("mMW".includes(char)) return 1;
  if (char === "w") return 0.85;
  return char === char.toLowerCase() ? 0.63 : 0.77;
}

/** Upper bound of the width of a text at the font size the plan names, without the text size of the system. */
export function tabTextWidth(text: string, caps: boolean, fontSize: number): number {
  const chars = [...(caps ? text.toUpperCase() : text)];
  return chars.reduce((sum, char) => sum + em(char) * fontSize + (caps ? TAB_LETTER_SPACING : 0), 0);
}

/** `room` is the inner width of the row, `fontScale` the text size of the system. */
export function planTabRow(options: { label: string; count?: number }[], room: number, fontScale: number): TabRowPlan {
  const plan = ({ caps, fontSize, side, beside }: typeof LARGE) => options.map(({ label, count }) => {
    const badge = count === undefined ? 0 : Math.max(18, String(count).length * 7 * fontScale + 10);
    const width = (text: string) => {
      const name = tabTextWidth(text, caps, fontSize) * fontScale;
      return Math.ceil((beside && badge ? name + COUNT_GAP + badge : Math.max(name, badge)) + 2 * side);
    };
    const minWidth = Math.max(44, ...label.split(/\s+/).map(width));
    return { minWidth, grow: Math.max(0, width(label) - minWidth) + 1 }; // Free room goes first to names of several words.
  });

  const line = room - TAB_GAP * (options.length - 1);
  for (const step of LINE_STEPS) {
    const tabs = plan(step);
    if (tabs.reduce((sum, tab) => sum + tab.minWidth, 0) <= line) return { columns: 0, ...step, tabs };
  }
  for (const columns of [2, 1] as const) {
    const cell = Math.floor((room - TAB_GAP * (columns - 1)) / columns);
    for (const step of LARGE_STEPS) {
      if (plan(step).every(tab => tab.minWidth <= cell)) {
        return { columns, ...step, tabs: options.map(() => ({ minWidth: cell, grow: 1 })) };
      }
    }
  }
  // One word is wider than the whole row: the letters get as much smaller as it needs.
  const widest = Math.max(...plan({ ...LARGE, side: 0 }).map(tab => tab.minWidth));
  const fontSize = Math.floor(((LARGE.fontSize * (room - 2 * LARGE.side)) / widest) * 10) / 10;
  return { columns: 1, ...LARGE, fontSize, tabs: options.map(() => ({ minWidth: room, grow: 1 })) };
}
