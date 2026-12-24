import { Text, View } from "react-native";
import { commandPlace, type CommandReview as Review } from "../lib/commandReview";
import { commandReviewCopy as copy } from "../lib/commandReviewCopy";
import { computerReviewCopy } from "../lib/computerReviewCopy";
import { visible } from "../lib/visibleText";
import { useTheme } from "../lib/useTheme";

// EK2-04: the whole command and where it runs, never cut and with no box of its own to scroll in. Always
// left to right, also in an Arabic app. A double or edge space is drawn as a marked sign.
export function CommandReview({ review }: { review: Review }) {
  const { colors } = useTheme();
  const place = commandPlace(review);
  const marked = [review.target, review.command].some(text => visible(text, true).some(piece => piece.mark));
  const rows = [[copy(place === "ssh" ? "server" : place === "run" ? "image" : "container"), review.target], [copy("command"), review.command]];
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "700" }}>
        {copy(place === "ssh" ? "sshTitle" : place === "run" ? "runTitle" : "execTitle")}
      </Text>
      {rows.map(([label, text], i) => (
        <View key={i} style={{ gap: 2 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{label}</Text>
          <Text style={{ color: colors.textPrimary, fontSize: 16, writingDirection: "ltr" }}>
            {"‎"}
            {visible(text, true).map((piece, n) => piece.mark
              ? <Text key={n} style={{ color: colors.warning, fontWeight: "700" }}>{piece.text}</Text> : piece.text)}
          </Text>
        </View>
      ))}
      {marked && <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{computerReviewCopy("marks")}</Text>}
    </View>
  );
}
