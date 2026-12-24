import type { ReactElement } from "react";
import { Text, View } from "react-native";
import type { ComputerReview as Review } from "../lib/computerReview";
import { computerReviewCopy as copy, type ComputerReviewKey } from "../lib/computerReviewCopy";
import { lineSigns } from "../lib/bidi";
import { reordered, scrollWays, visible } from "../lib/visibleText";
import { useTheme } from "../lib/useTheme";

type Dir = "auto" | "ltr" | "order";
/** Draws a text exactly: whole, with a mark for every sign that shows nothing.
 * The isolates (U+2066 … U+2069) are ours and keep a mark from turning the text around it. The same
 * signs in the text itself are marked and never drawn.
 * "order": every line left to right in the order it is typed (U+202D … U+202C), whatever its letters.
 * Android takes the direction of a line from its first strong sign, not from the style, so a line that
 * must run left to right starts with one (U+200E); so does every line without a right-to-left letter
 * ("{", "(1)"), which an Arabic layout would mirror. */
export const exactText = (colors: { textPrimary: string; warning: string }) => (text: string, dir: Dir = "auto", name = true) => {
  // A name stays on one line, so it has one direction.
  const signs = lineSigns(name ? text.replace(/\n/g, " ") : text, dir === "auto" ? "auto" : "ltr");
  let line = 0;
  return <Text style={{ color: colors.textPrimary, fontSize: 16, writingDirection: dir === "auto" ? "auto" : "ltr" }}>
    {signs[0]}
    {visible(text, name).map((piece, i) => {
      if (!piece.mark && dir === "order") return piece.text.replace(/[^\n]+/g, line => `\u202d${line}\u202c`).replace(/\n/g, "\n\u200e");
      if (!piece.mark && piece.text.startsWith("\n")) return `\n${signs[++line]}${piece.text.slice(1)}`;
      if (!piece.mark) return dir === "ltr" ? `⁦${piece.text}⁩` : piece.text;
      return <Text key={i} style={{ color: colors.warning, fontWeight: "700" }}>{`⁦${piece.text}⁩`}</Text>;
    })}
  </Text>;
};
/** A row with the text, and a second one when it is read in another order than it is written. */
export const exactWords = (exact: ReturnType<typeof exactText>, key: ComputerReviewKey, text: string, name = true): [ComputerReviewKey, ReactElement][] => [
  [key, exact(text, "auto", name)], ...(reordered(text) ? [["order", exact(text, "order", name)] as [ComputerReviewKey, ReactElement]] : [])];

// BIL-02 e: what the computer will type, press or scroll, and where. Whole, never cut: no line limit
// and no box of its own to scroll in. What shows nothing on a screen is drawn as a marked sign.
export function ComputerReview({ review }: { review: Review }) {
  const { colors } = useTheme();
  const { op, value, x, y, app, target: { appName, windowTitle, field, background } } = review;
  const marked = [value, app, appName, windowTitle, field?.label ?? "", field?.role ?? ""].some(text => visible(text, true).some(piece => piece.mark));
  const exact = exactText(colors);
  const plain = (text: string) => <Text style={{ color: colors.textPrimary, fontSize: 16 }}>{text}</Text>;
  const ways = op === "scroll" ? scrollWays(value) : null;
  const words = (key: ComputerReviewKey, text: string, name = true) => exactWords(exact, key, text, name);
  const rows: [ComputerReviewKey, ReactElement][] = [
    ...(op === "type" ? words("text", value, false) : [[op === "key" ? "keys" : "scroll",
      ways ? plain(ways.map(w => copy(w.way, w.by)).join(" · ")) : exact(value, "ltr")] as [ComputerReviewKey, ReactElement]]),
    // Two apps can have one name, so the identifier is always there.
    ...(appName ? words("app", appName) : []),
    ["app", exact(app, "ltr")],
    ...(windowTitle ? words("window", windowTitle) : [["window", plain(copy("noTitle"))] as [ComputerReviewKey, ReactElement]]),
  ];
  if (op !== "scroll") rows.push(...(field ? words("field", field.label || field.role) : [["field", plain(copy("noField"))] as [ComputerReviewKey, ReactElement]]));
  if (field?.label) rows.push(...words("role", field.role));
  if (x !== null && y !== null) rows.push(["point", exact(`${x}, ${y}`, "ltr")]);
  if (background) rows.push(["mode", plain(copy("behind"))]);
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "700" }}>
        {copy(op === "type" ? "typeTitle" : op === "key" ? "keyTitle" : "scrollTitle")}
      </Text>
      {rows.map(([key, node], i) => (
        <View key={i} style={{ gap: 2 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{copy(key)}</Text>
          {node}
        </View>
      ))}
      {marked && <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{copy("marks")}</Text>}
    </View>
  );
}
