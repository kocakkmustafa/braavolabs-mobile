import { Text } from "react-native";
import { formatDate, useT } from "../lib/i18n";
import { readRunApproval } from "../lib/runCostConsent";
import { runCostCopy } from "../lib/runCostConsentCopy";
import { useTheme } from "../lib/useTheme";

/** MAL-02: the cost approval recorded with this run (GET /runs/:id `costConsent`). No record or an unreadable one: no line. */
export function RunCostApproval({ value }: { value: unknown }) {
  const { colors } = useTheme();
  useT(); // re-render on a language change
  const approval = readRunApproval(value);
  if (!approval) return null;
  const date = formatDate(approval.at, { year: "numeric", month: "short", day: "numeric" });
  // The amount is left-to-right data inside a sentence that may run right to left: isolated, never reordered.
  const text = approval.amount === null
    ? runCostCopy("approvedNoLimit")
    : runCostCopy("approvedUpTo").replace("{amount}", () => `⁦${approval.amount}⁩`);
  return (
    <Text testID="run-cost-approval" style={{ color: colors.textMuted, marginBottom: 12 }}>
      {text.replace("{date}", () => date)}
    </Text>
  );
}
