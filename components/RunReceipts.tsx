import { Text } from "react-native";
import { useT } from "../lib/i18n";
import { receiptLines } from "../lib/receiptCoverage";
import { useTheme } from "../lib/useTheme";
import { GlassCard } from "./GlassCard";

/**
 * MAL-03 / GOZ-04: what this run's receipts cover and whether they match its recorded cost. Draws nothing until the
 * server sends receipts for this very run (RUN_RECEIPT_USAGE, off). Read only.
 */
export function RunReceipts({ runId, detail }: { runId: string; detail: unknown }) {
  const { colors } = useTheme();
  const t = useT();
  const lines = receiptLines(runId, detail, t);
  if (!lines.length) return null;
  return (
    <GlassCard style={{ marginBottom: 12, gap: 4 }}>
      <Text accessibilityRole="header" style={{ color: colors.textMuted }}>{t("receipt.title")}</Text>
      {lines.map((line, at) => (
        <Text key={at} selectable style={{ color: colors.textPrimary, fontSize: 13, lineHeight: 19 }}>{line}</Text>
      ))}
    </GlassCard>
  );
}
