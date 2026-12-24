import { Text, View, useWindowDimensions } from "react-native";
import type { Approval } from "../lib/api";
import { spokenText } from "../lib/exactText";
import { useT } from "../lib/i18n";
import { normalizeApprovalDetails } from "../lib/inboxModel";
import { useTheme } from "../lib/useTheme";
import { ExactText } from "./ExactText";

/** Onay ayrıntıları: dört satır; eksik/bilinmeyen değer "Bilinmiyor" (asla boş ya da uydurma). */
export function ApprovalDetailsBlock({ approval }: { approval: Pick<Approval, "details"> }) {
  const { colors } = useTheme();
  const t = useT();
  const d = normalizeApprovalDetails(approval.details);
  // Büyük yazı ölçeğinde etiket ve değer alt alta (etiket kelime ortasından kırılmasın).
  const stacked = useWindowDimensions().fontScale > 1.3;
  const unknown = t("approvals.details.unknown");
  const rows: [string, string, boolean][] = [
    [t("approvals.details.risk"), d.risk ? t(`approvals.details.risk.${d.risk}`) : unknown, d.risk === null],
    [t("approvals.details.permissions"), d.permissions ? d.permissions.join(", ") : unknown, d.permissions === null],
    [t("approvals.details.dataTransfer"), d.dataTransfer ? d.dataTransfer.join(", ") : unknown, d.dataTransfer === null],
    [
      t("approvals.details.reversible"),
      d.reversible === null ? unknown : d.reversible ? t("approvals.details.yes") : t("approvals.details.no"),
      d.reversible === null,
    ],
  ];
  return (
    <View style={{ marginTop: 10, gap: 4 }}>
      {rows.map(([label, value, isUnknown]) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}: ${spokenText(value, t, { line: true })}`}
          style={{ flexDirection: stacked ? "column" : "row", gap: stacked ? 0 : 8 }}
        >
          <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular", ...(stacked ? {} : { width: 92 }) }}>{label}</Text>
          <View style={stacked ? undefined : { flex: 1 }}>
            <ExactText
              line
              text={value}
              style={{
                fontSize: 12,
                lineHeight: 17,
                color: isUnknown ? colors.textFaint : colors.textSecondary,
                fontFamily: "Inter_400Regular",
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
