import { Text, type TextStyle } from "react-native";
import { lineSigns } from "../lib/bidi";
import { useTheme } from "../lib/useTheme";
import { visible } from "../lib/visibleText";

/** A text somebody agrees to, as it is. A character that shows nothing or turns the text around it is drawn as a marked sign,
 * and every line has a direction of its own on both systems. "ltr" is for commands, code, paths, addresses and JSON.
 * Never selectable: a copy would carry the signs that are only drawn. */
export function ExactText({ text, style, header, dir = "auto" }: {
  text: string; style?: TextStyle; header?: boolean; dir?: "auto" | "ltr";
}) {
  const { colors } = useTheme();
  const signs = lineSigns(text, dir);
  let line = 0;
  return (
    <Text accessibilityRole={header ? "header" : undefined}
      style={[{ color: colors.textPrimary, fontSize: 14, lineHeight: 20, writingDirection: dir }, style]}>
      {signs[0]}
      {visible(text).map((piece, i) => {
        // A new line only ever begins a plain piece.
        if (!piece.mark) return piece.text.startsWith("\n") ? `\n${signs[++line]}${piece.text.slice(1)}` : piece.text;
        if (piece.text === "↵") return null;
        if (piece.text === "␣") return " ";
        if (piece.text === "⇥") return "\t";
        return <Text key={i} style={{ color: colors.warning, fontWeight: "700" }}>{`\u2066${piece.text}\u2069`}</Text>;
      })}
    </Text>
  );
}
