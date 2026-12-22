import type { ReactElement } from "react";
import { Text, View } from "react-native";
import type { ComputerReview as Review } from "../lib/computerReview";
import { computerReviewCopy as copy, type ComputerReviewKey } from "../lib/computerReviewCopy";
import { scrollWays, visible } from "../lib/visibleText";
import { useTheme } from "../lib/useTheme";

// BIL-02 e: what the computer will type, press or scroll, and where. Whole, never cut: no line limit
// and no box of its own to scroll in. What shows nothing on a screen is drawn as a marked sign.
export function ComputerReview({ review }: { review: Review }) {
  const { colors } = useTheme();
  const { op, value, x, y, app, target: { appName, windowTitle, field } } = review;
  let marked = false;
  // The isolates (U+2066 … U+2069) are ours and keep a mark from turning the text around it. The same
  // signs in the text itself are marked and never drawn.
  const exact = (text: string, dir: "auto" | "ltr" = "auto") => (
    <Text style={{ color: colors.textPrimary, fontSize: 16, writingDirection: dir }}>
      {visible(text).map((piece, i) => {
        if (!piece.mark) return dir === "ltr" ? `⁦${piece.text}⁩` : piece.text;
        marked = true;
        return <Text key={i} style={{ color: colors.warning, fontWeight: "700" }}>{`⁦${piece.text}⁩`}</Text>;
      })}
    </Text>
  );
  const plain = (text: string) => <Text style={{ color: colors.textPrimary, fontSize: 16 }}>{text}</Text>;
  const ways = op === "scroll" ? scrollWays(value) : null;
  const rows: Array<[ComputerReviewKey, ReactElement]> = [
    [op === "type" ? "text" : op === "key" ? "keys" : "scroll",
      ways ? plain(ways.map(w => copy(w.way, w.by)).join(" · ")) : exact(value, op === "type" ? "auto" : "ltr")],
    ["app", appName ? exact(appName) : exact(app, "ltr")],
    ["window", windowTitle ? exact(windowTitle) : plain(copy("noTitle"))],
  ];
  if (op !== "scroll") rows.push(["field", field ? exact(field.label || field.role) : plain(copy("noField"))]);
  if (field?.label) rows.push(["role", exact(field.role)]);
  if (x !== null && y !== null) rows.push(["point", exact(`${x}, ${y}`, "ltr")]);
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "700" }}>
        {copy(op === "type" ? "typeTitle" : op === "key" ? "keyTitle" : "scrollTitle")}
      </Text>
      {rows.map(([key, node]) => (
        <View key={key} style={{ gap: 2 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{copy(key)}</Text>
          {node}
        </View>
      ))}
      {marked && <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{copy("marks")}</Text>}
    </View>
  );
}
