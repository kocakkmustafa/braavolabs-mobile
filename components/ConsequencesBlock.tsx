import { Text, View } from "react-native";
import type { Approval } from "../lib/api";
import { decisionConsequences } from "../lib/decisionConsequences";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** BRA-241 / MOB-08: "If you approve / If you reject" lines; an unknown outcome or amount is said as unknown, never as zero. */
export function ConsequencesBlock({ approval }: { approval: Approval }) {
  const { colors } = useTheme();
  const t = useT();
  const c = decisionConsequences(approval);
  if (!c) return null;
  const rows: [string, string][] = [
    [t("approvals.consequence.ifApprove"), t(c.approve)],
    [t("approvals.consequence.ifReject"), t(c.reject)],
  ];
  // A known amount is already the card's own amount line below; only an unknown one needs saying here.
  if (c.amount?.kind === "unknown") rows.unshift([t("approvals.consequence.amount"), t("approvals.consequence.amountUnknown")]);
  return (
    <View style={{ marginTop: 10, gap: 4 }} testID="approval-consequences">
      {rows.map(([label, value]) => (
        <View key={label} accessible accessibilityLabel={`${label}: ${value}`}>
          <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular" }}>{label}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: colors.textSecondary, fontFamily: "Inter_400Regular" }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}
