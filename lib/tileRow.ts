import { tabTextWidth } from "./tabRow";
import { wordSize } from "./buttonRow";

const GAP = 10; // between two tiles, the same on every screen
const SIDES = 28; // left and right inside a tile

/** Width of a figure in parts of the font size: Geist SemiBold rounded up. Any sign it does not name counts as a wide one. */
const figureEm = (sign: string) => (/[.,\s؜‎‏]/.test(sign) ? 0.3 : /\p{Nd}/u.test(sign) ? 0.68 : "$€".includes(sign) ? 0.75 : sign >= "ᄀ" ? 1 : 0.92);
const figureWidth = (figure: string, fontSize: number) => [...figure].reduce((sum, sign) => sum + figureEm(sign), 0) * fontSize;

/** The font size, `fontSize` or smaller, at which a figure and its unit stand on one line in `room`. */
export function figureSize(figure: string, fontSize: number, room: number, fontScale: number): number {
  const width = figureWidth(figure, fontSize) * fontScale;
  return fontScale > 1 && width > room ? Math.floor(((fontSize * room) / width) * 10) / 10 : fontSize;
}

/** Two texts on one line, only while both fit; at the normal size always. */
export function besideFigure(figure: string, fontSize: number, text: string, textSize: number, room: number, fontScale: number): boolean {
  return fontScale <= 1 || (figureWidth(figure, fontSize) + tabTextWidth(text, false, textSize)) * fontScale + GAP <= room;
}

export interface TileRow { columns: number; valueSize: number; labelSize: number }

/**
 * The figure tiles of a row: as many beside each other as leave room for every figure with its unit and for every word
 * of the names, else fewer, at the end one below the other. What is wider than a whole row gets smaller letters.
 * `most`: the tiles beside each other at normal text, where nothing moves. `row`: the width of the row. `beside`: what
 * stands beside a name inside its tile.
 */
export function tileRow(tiles: { value: string; label: string }[], most: number, row: number, valueSize: number, labelSize: number, fontScale: number, beside = 0): TileRow {
  const plan = (columns: number) => {
    const room = (row - GAP * (columns - 1)) / columns - SIDES;
    return {
      columns,
      valueSize: Math.min(...tiles.map(({ value }) => figureSize(value, valueSize, room, fontScale))),
      labelSize: wordSize(tiles.map(({ label }) => label), labelSize, room - beside, fontScale),
    };
  };
  for (let columns = most; columns > 1; columns--) {
    const now = plan(columns);
    if (now.valueSize === valueSize && now.labelSize === labelSize) return now;
  }
  return plan(1);
}
