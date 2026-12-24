import { Text, View, type TextStyle } from "react-native";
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
      style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20, writingDirection: dir }, style]}>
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
        <Text style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20 }, style, { writingDirection: "ltr" }]}>
          {many ? turned.map((row, r) => `${r ? "\n" : ""}${ORDER_LINE}${exactPieces(row, options).map(piece => piece.mark ? piece.text : inOrder(piece.text)).join("")}`).join("")
            : turned.map((row, r) => [`${r ? "\n" : ""}${ORDER_LINE}`,
            ...exactPieces(row, options).map((piece, i) => piece.mark ? mark(piece.text, `${r}.${i}`) : inOrder(piece.text))])}
        </Text>
      </>}
    </View>
  );
}
