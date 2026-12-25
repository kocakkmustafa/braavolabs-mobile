import { Text, View } from "react-native";
import type { Approval } from "../lib/api";
import { useT } from "../lib/i18n";
import { outsideAsk } from "../lib/outsideAsk";
import { useTheme } from "../lib/useTheme";
import { ExactText } from "./ExactText";

/** OTO-02: who asks from outside, and its words apart from ours: behind a bar, on a ground of their own, as plain text in
 * which nothing can be pressed. What an answer does is said only while one can be given (`open`). Drawn whole: there is no yes for a part. */
export function OutsideAskBlock({ approval, open }: { approval: Pick<Approval, "type" | "outsideAsk">; open: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  const ask = outsideAsk(approval);
  const own = { fontSize: 12.5, lineHeight: 18, color: colors.textSecondary, fontFamily: "Inter_400Regular" } as const;
  const label = { fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular" } as const;
  return (
    <View testID="approval-outside" style={{ marginTop: 8, gap: 6 }}>
      <Text style={own}>{t("approvals.outside.note")}</Text>
      {ask ? <>
        <View>
          <Text style={label}>{`${t("approvals.outside.program")} · ${ask.platform}`}</Text>
          <ExactText line text={ask.program} style={{ fontSize: 13, lineHeight: 18, color: colors.textPrimary, fontFamily: "Inter_500Medium" }} />
        </View>
        <Text style={label}>{t("approvals.outside.words")}</Text>
        <View testID="approval-outside-words" style={{ borderStartWidth: 3, borderStartColor: colors.warning, backgroundColor: colors.selected, borderRadius: 8, padding: 10 }}>
          <ExactText prose text={ask.text} style={{ fontSize: 13, lineHeight: 19, color: colors.textPrimary, fontFamily: "Inter_400Regular" }} />
        </View>
        {open ? <Text style={own}>{t("approvals.outside.effect")}</Text> : null}
      </> : open ? (
        <Text style={{ ...own, color: colors.warning, fontFamily: "Inter_500Medium" }}>{t("approvals.outside.missing")}</Text>
      ) : null}
    </View>
  );
}
