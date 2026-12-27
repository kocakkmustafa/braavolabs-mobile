import { tabTextWidth } from "./tabRow";

const LABEL = 14; // font size of a button label
const SIDES = 36; // left and right inside a button
const CARD = 64; // the page and the card, both sides: the same on every screen with a decision
const GAP = 8;
const ICON = 26; // icon and gap; from 1.5 on the icon stands above the label
/** Chinese, Japanese and Korean lines end after any sign. */
const ANY_SIGN = /\s+|(?=[⺀-鿿가-힯＀-￯])/;

const longest = (words: string[], fontSize: number) => Math.max(0, ...words.map(word => tabTextWidth(word, false, fontSize)));

/**
 * Two decision buttons stand below each other when the longest word of one of them has no room beside the other. `labels`:
 * every text the buttons can show, so that a press never moves them. The order stays the same.
 */
export function buttonsBelow(labels: string[], icons: boolean, width: number, fontScale: number): boolean {
  const room = (width - CARD - GAP) / 2 - SIDES - (icons && fontScale < 1.5 ? ICON : 0);
  // The widths are rounded up. At the normal size only a word that really breaks moves a button.
  const rounded = fontScale > 1 ? 1 : 0.93;
  return longest(labels.flatMap(label => label.split(/\s+/)), LABEL) * fontScale * rounded > room;
}

/** The largest text size at which no word of `text` breaks in `room`; undefined when the system's size has room. */
export function wordScale(text: string, fontSize: number, room: number, fontScale: number): number | undefined {
  const word = longest(text.split(ANY_SIGN), fontSize);
  return fontScale > 1 && word * fontScale > room ? Math.max(1, Math.floor((room / word) * 100) / 100) : undefined;
}

/** The same for a button that has the whole width of a card. */
export const labelScale = (label: string, width: number, fontScale: number) => wordScale(label, LABEL, width - CARD - SIDES, fontScale);
