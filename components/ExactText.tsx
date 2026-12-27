import { Fragment } from "react";
import { I18nManager, Text, View, type TextStyle } from "react-native";
import { inOrder, lineSigns, ORDER_LINE, reordersLine } from "../lib/bidi";
import { computerReviewCopy } from "../lib/computerReviewCopy";
import { exactPieces, spokenText, type ExactOptions } from "../lib/exactText";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

const MANY = 300;
/** A text somebody agrees to, as it is. A character that shows nothing or turns the text around it is drawn as a marked sign,
 * and every line has a direction of its own on both systems. "ltr" is for commands, code, paths, addresses and JSON.
 * A line that is read in another order than it is written is drawn a second time in its own order.
 * Never selectable: a copy would carry the signs that are only drawn. */
export function ExactText({ text, style, header, dir = "auto", ...options }: {
  text: string; style?: TextStyle; header?: boolean; dir?: "auto" | "ltr";
} & ExactOptions) {
  const { colors } = useTheme();
  const t = useT();
  const pieces = exactPieces(text, options);
  const marked = pieces.some(piece => piece.mark);
  // Code and JSON of several lines stand at the left edge in Arabic too. React Native swaps the two sides there.
  const block: TextStyle | undefined = dir === "ltr" && !options.line ? { textAlign: I18nManager.isRTL ? "right" : "left" } : undefined;
  const rows = options.line ? [text] : text.split("\n");
  const signs = lineSigns(options.line ? text.replace(/\n/g, " ") : text, dir);
  const turned = rows.filter(row => reordersLine(row, dir));
  // A background of its own: the same letters typed into the text never have it, whatever the colour of the text.
  const mark = (sign: string, key: string) =>
    <Text key={key} style={{ color: colors.warning, backgroundColor: colors.surfaceVariant, fontWeight: "700" }}>{`⁦${sign}⁩`}</Text>;
  // Thousands of drawn signs would stop the screen: then the whole text is one marked run, with the signs in it.
  const many = pieces.filter(piece => piece.mark).length > MANY;
  let line = 0;
  const main = (
    <Text accessibilityRole={header ? "header" : undefined} accessibilityLabel={marked ? spokenText(text, t, options) : undefined}
      style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20, writingDirection: dir }, block, style]}>
      {signs[0]}
      {many ? mark(pieces.map(piece => piece.text.startsWith("\n") ? `\n${signs[++line]}${piece.text.slice(1)}` : piece.text).join(""), "all")
        : pieces.map((piece, i) => piece.mark ? mark(piece.text, String(i))
        : piece.text.startsWith("\n") ? `\n${signs[++line]}${piece.text.slice(1)}` : piece.text)}
    </Text>
  );
  if (!marked && !turned.length) return main;
  const note = { color: colors.textSecondary, fontSize: 13, paddingHorizontal: style?.paddingHorizontal } as const;
  return (
    <View style={{ gap: 4 }}>
      {main}
      {marked && <Text style={note}>{computerReviewCopy("marks")}</Text>}
      {turned.length > 0 && <>
        <Text style={note}>{computerReviewCopy("order")}</Text>
        <Text style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20 }, block, style, { writingDirection: "ltr" }]}>
          {many ? turned.map((row, r) => `${r ? "\n" : ""}${ORDER_LINE}${exactPieces(row, options).map(piece => piece.mark ? piece.text : inOrder(piece.text)).join("")}`).join("")
            : turned.map((row, r) => [`${r ? "\n" : ""}${ORDER_LINE}`,
            ...exactPieces(row, options).map((piece, i) => piece.mark ? mark(piece.text, `${r}.${i}`) : inOrder(piece.text))])}
        </Text>
      </>}
    </View>
  );
}

/** The app's own words in a line that also names something foreign. */
export type LinePart = string | { own: string };
export const own = (text: string): LinePart => ({ own: text });
/** Foreign parts with the app's sign between them. */
export const between = (parts: readonly string[], sign: string): LinePart[] => parts.flatMap((part, i) => i ? [own(sign), part] : [part]);
const SLOT = "\ue000";
/** A sentence of the app with one foreign value in it: `say` gets what to put in the place of the value. */
export const around = (say: (slot: string) => string, parts: readonly LinePart[]): LinePart[] => {
  const [before, ...after] = say(SLOT).split(SLOT);
  return [own(before), ...parts, own(after.join(""))].filter(part => typeof part === "string" || part.own !== "");
};

const FSI = String.fromCharCode(0x2068), PDI = String.fromCharCode(0x2069);
const LRM = String.fromCharCode(0x200e), RLM = String.fromCharCode(0x200f);

const RTL_WRITING = /[֐-ࣿיִ-﷿ﹰ-ﻼ\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/** One line made of the app's own words and foreign parts. Only the foreign parts are drawn as ExactText draws them, each
 * apart from the words around it: the app's words need no note, and a sign in a name turns nothing outside the name.
 * The line runs in the direction of the app. */
export function ExactLine({ parts, style, header, emoji }: { parts: readonly LinePart[]; style?: TextStyle; header?: boolean; emoji?: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  if (parts.length === 1 && typeof parts[0] === "string") return <ExactText line emoji={emoji} header={header} text={parts[0]} style={style} />;
  const line = { line: true, emoji };
  const rtl = I18nManager.isRTL;
  const mark = (sign: string, key: string) =>
    <Text key={key} style={{ color: colors.warning, backgroundColor: colors.surfaceVariant, fontWeight: "700" }}>{`⁦${sign}⁩`}</Text>;
  const drawn = parts.map(part => {
    if (typeof part !== "string") return { own: part.own };
    const pieces = exactPieces(part, line);
    const marks = pieces.filter(piece => piece.mark).length;
    // Letters or numbers of a right-to-left writing, or any text in a line that runs so, would move the words beside it.
    return { text: part, pieces, marks, apart: rtl || RTL_WRITING.test(part), turned: reordersLine(part, "auto") };
  });
  const marked = drawn.some(part => part.marks);
  const turned = drawn.filter(part => part.turned);
  const note = { color: colors.textSecondary, fontSize: 13, paddingHorizontal: style?.paddingHorizontal } as const;
  const main = (
    <Text accessibilityRole={header ? "header" : undefined}
      accessibilityLabel={marked ? drawn.map(part => part.text === undefined ? part.own : spokenText(part.text, t, line)).join("") : undefined}
      style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20, writingDirection: rtl ? "rtl" : "ltr" }, style]}>
      {rtl ? RLM : LRM}
      {drawn.map((part, i) => part.pieces === undefined ? part.own : <Fragment key={i}>
        {part.apart ? FSI : ""}
        {part.marks > MANY ? mark(part.pieces.map(piece => piece.text).join(""), "all")
          : part.pieces.map((piece, n) => piece.mark ? mark(piece.text, String(n)) : piece.text)}
        {part.apart ? PDI : ""}
      </Fragment>)}
    </Text>
  );
  if (!marked && !turned.length) return main;
  return (
    <View style={{ gap: 4 }}>
      {main}
      {marked && <Text style={note}>{computerReviewCopy("marks")}</Text>}
      {turned.length > 0 && <>
        <Text style={note}>{computerReviewCopy("order")}</Text>
        {turned.map((part, i) => <Text key={i} style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20 }, style, { writingDirection: "ltr" }]}>
          {ORDER_LINE}
          {part.marks! > MANY ? part.pieces!.map(piece => piece.mark ? piece.text : inOrder(piece.text)).join("")
            : part.pieces!.map((piece, n) => piece.mark ? mark(piece.text, String(n)) : inOrder(piece.text))}
        </Text>)}
      </>}
    </View>
  );
}
