import { Text, View, useWindowDimensions } from "react-native";
import type { Approval } from "../lib/api";
import { externalControl } from "../lib/controlWords";
import { spokenText, type ExactOptions } from "../lib/exactText";
import { useT } from "../lib/i18n";
import { escapeTexts, hiddenFields, normalizeApprovalDetails } from "../lib/inboxModel";
import { useTheme } from "../lib/useTheme";
import { ExactText } from "./ExactText";

interface Row { label: string; value: string; unknown?: boolean; dir?: "ltr"; options: ExactOptions }

/** Onay ayrıntıları: dört satır; eksik/bilinmeyen değer "Bilinmiyor" (asla boş ya da uydurma).
 * `full`: the card on which the whole approval is read. Nothing is shortened there, and a sandbox escape shows its whole
 * target and the agent's words. Wherever something is left out, the block says so. */
export function ApprovalDetailsBlock({ approval, full = false }: { approval: Pick<Approval, "details" | "additionalText" | "artifact"> & Partial<Pick<Approval, "type" | "description">>; full?: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  const d = normalizeApprovalDetails(approval.details, full);
  const escape = full ? escapeTexts(approval) : { target: null, agentText: null };
  const control = externalControl(approval)?.target; // the title above names the action alone
  const data = d.dataTransfer?.join(", ");
  const target = control ?? escape.target, { agentText } = escape;
  const hidden = full ? hiddenFields(approval) : null;
  // Büyük yazı ölçeğinde etiket ve değer alt alta (etiket kelime ortasından kırılmasın).
  const stacked = useWindowDimensions().fontScale > 1.3;
  const row = (label: string, value: string | null | undefined): Row =>
    ({ label: t(label), value: value ?? t("approvals.details.unknown"), unknown: value === null || value === undefined, options: { line: true } });
  const rows: Row[] = [
    row("approvals.details.risk", d.risk && t(`approvals.details.risk.${d.risk}`)),
    row("approvals.details.permissions", d.permissions?.join(", ")),
    ...(control && data && ` · ${control}`.endsWith(` · ${data}`) ? [] : [row("approvals.details.dataTransfer", data)]),
    row("approvals.details.reversible", d.reversible === null ? null : d.reversible ? t("approvals.details.yes") : t("approvals.details.no")),
    ...(target ? [{ ...row("approvals.details.target", target), dir: "ltr" as const, options: { line: true, strict: true } }] : []),
    ...(agentText ? [{ ...row("approvals.details.agentText", agentText), options: {} }] : []),
  ];
  const warning = { fontSize: 12, lineHeight: 17, color: colors.warning, fontFamily: "Inter_500Medium" } as const;
  return (
    <View style={{ marginTop: 10, gap: 4 }}>
      {rows.map(({ label, value, unknown, dir, options }) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}: ${spokenText(value, t, options)}`}
          style={{ flexDirection: stacked ? "column" : "row", gap: stacked ? 0 : 8 }}
        >
          <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: "Inter_400Regular", ...(stacked ? {} : { width: 92 }) }}>{label}</Text>
          <View style={stacked ? undefined : { flex: 1 }}>
            <ExactText
              {...options}
              dir={dir}
              text={value}
              style={{
                fontSize: 12,
                lineHeight: 17,
                color: unknown ? colors.textFaint : colors.textSecondary,
                fontFamily: "Inter_400Regular",
              }}
            />
          </View>
        </View>
      ))}
      {hidden ? (
        <View>
          {hidden.names ? <>
            <Text style={warning}>{t("approvals.valuesHidden")}</Text>
            <ExactText line dir="ltr" text={hidden.names} style={warning} />
          </> : null}
          {hidden.more ? <Text style={warning}>{t("approvals.valuesUnnamed", { n: hidden.more })}</Text> : null}
        </View>
      ) : null}
      {d.cut ? <Text style={warning}>{t("approvals.details.cut")}</Text> : null}
    </View>
  );
}
