import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import type { ComputerClick as Click } from "../lib/computerClick";
import { computerReviewCopy as copy, type ComputerReviewKey } from "../lib/computerReviewCopy";
import { visible } from "../lib/visibleText";
import { useTheme } from "../lib/useTheme";
import { ComputerPreview } from "./ComputerPreview";
import { exactText, exactWords } from "./ComputerReview";

// BIL-05: where the computer will click. The app, the title of the window and the point come from the
// signed bytes; the picture is drawn only when it is the one those bytes name. `onShown` says whether
// that picture is on the screen now: without it nobody can say yes.
export function ComputerClick({ click, onShown }: { click: Click; onShown: (shown: boolean) => void }) {
  const { colors } = useTheme();
  const [seen, setSeen] = useState(false);
  const report = useCallback((shown: boolean) => { setSeen(shown); onShown(shown); }, [onShown]);
  const exact = exactText(colors);
  const plain = (key: ComputerReviewKey) => <Text style={{ color: colors.textPrimary, fontSize: 16 }}>{copy(key)}</Text>;
  const rows = [
    ["app", exact(click.app, "ltr")] as const,
    ...(click.windowTitle ? exactWords(exact, "window", click.windowTitle) : [["window", plain("noTitle")] as const]),
    ["point", exact(`${click.x}, ${click.y}`, "ltr")] as const,
    ["mode", plain(click.background ? "behind" : "front")] as const,
  ];
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 18, fontWeight: "700" }}>{copy("clickTitle")}</Text>
      {rows.map(([key, node], i) => (
        <View key={i} style={{ gap: 2 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{copy(key)}</Text>
          {node}
        </View>
      ))}
      {visible(click.windowTitle, true).some(piece => piece.mark) && <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{copy("marks")}</Text>}
      <ComputerPreview card={click.card} expects={click} onShown={report} />
      <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, fontSize: 13 }}>{copy(seen ? "pictureNote" : "pictureWaiting")}</Text>
    </View>
  );
}
