import { tabTextWidth } from "./tabRow";

const LABEL = 14; // font size of a button label
const SIDES = 36; // left and right inside a button
const CARD = 64; // the page and the card, both sides: the same on every screen with a decision
const GAP = 8;
const ICON = 26; // icon and gap; from 1.5 on the icon stands above the label
/** Chinese, Japanese and Korean lines end after any sign. */
const ANY_SIGN = /\s+|(?=[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef])/;

const longest = (words: string[], fontSize: number) => Math.max(0, ...words.map(word => tabTextWidth(word, false, fontSize)));

/** The font size, `fontSize` or smaller, at which no word of the texts breaks in `room` at the text size of the system. */
export function wordSize(text: string | string[], fontSize: number, room: number, fontScale: number): number {
  const word = longest([text].flat().flatMap(one => one.split(ANY_SIGN)), fontSize) * fontScale;
  return fontScale > 1 && word > room ? Math.floor(((fontSize * room) / word) * 10) / 10 : fontSize;
}

/**
 * Two decision buttons stand below each other when the longest word of one of them has no room beside the other. `labels`:
 * every text the buttons can show, so that a press never moves them. The order stays the same. A word wider than a whole
 * button makes the letters of both as much smaller as it needs.
 */
export function buttonRow(labels: string[], icons: boolean, width: number, fontScale: number): { below: boolean; labelSize: number } {
  const room = (width - CARD - GAP) / 2 - SIDES - (icons && fontScale < 1.5 ? ICON : 0);
  // The widths are rounded up. At the normal size only a word that really breaks moves a button.
  const rounded = fontScale > 1 ? 1 : 0.93;
  const below = longest(labels.flatMap(label => label.split(/\s+/)), LABEL) * fontScale * rounded > room;
  return { below, labelSize: below ? wordSize(labels, LABEL, width - CARD - SIDES, fontScale) : LABEL };
}
