import { I18nManager, Text } from "react-native";
import { useLocale, useT } from "../lib/i18n";
import { receiptLines } from "../lib/receiptCoverage";
import { useTheme } from "../lib/useTheme";
import { GlassCard } from "./GlassCard";

/**
 * MAL-03 / GOZ-04: what this run's receipts cover and whether they match its recorded cost. Draws nothing until the
 * server sends receipts for this very run. Read only.
 */
export function RunReceipts({ runId, detail }: { runId: string; detail: unknown }) {
  const { colors } = useTheme();
  const t = useT();
  const rtl = useLocale() === "ar";
  // Agent names and amounts are left-to-right data: isolated, so they do not reorder an Arabic line.
  const say: typeof t = (key, values) => t(key, rtl && values
    ? Object.fromEntries(Object.entries(values).map(([name, value]) => [name, `\u2068${value}\u2069`])) : values);
  // An indented line belongs to the one above it: one text, so a screen reader says both together.
  const lines: string[] = [];
  for (const line of receiptLines(runId, detail, say)) {
    if (line.startsWith(" ") && lines.length) lines[lines.length - 1] += "\n" + line;
    else lines.push(line);
  }
  if (!lines.length) return null;
  // In a mirrored layout React Native swaps left and right for text too, so "left" is then the right-hand side.
  const direction = { writingDirection: rtl ? "rtl" : "ltr", textAlign: rtl !== I18nManager.isRTL ? "right" : "left" } as const;
  return (
    <GlassCard style={{ marginBottom: 12, gap: 4 }}>
      <Text accessibilityRole="header" style={{ color: colors.textMuted, ...direction }}>{t("receipt.title")}</Text>
      {lines.map((line, at) => (
        <Text key={at} selectable style={{ color: colors.textPrimary, fontSize: 13, lineHeight: 19, ...direction }}>{line}</Text>
      ))}
    </GlassCard>
  );
}
