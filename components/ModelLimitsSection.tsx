import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import {
  parseBudgetView, parseModelsOverview, resolveModelAuthority,
  type BudgetView, type ModelsOverviewView,
} from "../lib/modelAuthority";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { SectionHead } from "./SectionHead";

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; overview: ModelsOverviewView; budget: BudgetView | null };

/** Read-only: what the server lets each company model do, per the spending policy. No setter here (none on main). */
export function ModelLimitsSection({ token, companyId }: { token: string; companyId: string }) {
  const { colors } = useTheme();
  const t = useT();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    (async () => {
      try {
        const overview = parseModelsOverview(await api.companyModelsOverview(token, companyId, { signal: controller.signal }));
        // A failed budget read is not fatal: metered models become "unverified" instead of allowed.
        const budget = await api.companySummaryRaw(token, companyId, { signal: controller.signal })
          .then(raw => { try { return parseBudgetView(raw, companyId); } catch { return null; } }, () => null);
        if (!controller.signal.aborted) setState({ status: "ready", overview, budget });
      } catch {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    })();
    return () => controller.abort();
  }, [token, companyId, attempt]);

  return (
    <View accessibilityLabel={t("modelLimits.title")}>
      <SectionHead title={t("modelLimits.title")} />
      <GlassCard style={{ marginBottom: 16, gap: 12 }}>
        {state.status === "loading" ? <Text style={{ color: colors.textMuted }}>{t("modelLimits.loading")}</Text> : null}
        {state.status === "error" ? <Text accessibilityRole="alert" style={{ color: colors.warning, lineHeight: 20 }}>{t("modelLimits.loadFailed")}</Text> : null}
        {state.status === "error" ? <Button variant="ghost" onPress={() => setAttempt(a => a + 1)}>{t("common.retry")}</Button> : null}
        {state.status === "ready" && state.overview.rows.length === 0 ? <Text style={{ color: colors.textMuted }}>{t("modelLimits.empty")}</Text> : null}
        {state.status === "ready" ? state.overview.rows.map(row => {
          const auth = resolveModelAuthority(row, state.budget);
          return (
            <View key={row.id} accessible accessibilityLabel={`${row.id}. ${t(`modelLimits.${auth.key}`)}`} style={{ gap: 2 }}>
              <Text style={{ color: auth.usable ? colors.textPrimary : colors.textMuted, fontFamily: "Inter_600SemiBold", fontSize: 14 }}>
                {row.provider ? `${row.provider} · ${row.id}` : row.id}
              </Text>
              <Text style={{ color: auth.usable ? colors.textSecondary : colors.warning, fontSize: 12, lineHeight: 18 }}>{t(`modelLimits.${auth.key}`)}</Text>
              {row.runCountThisMonth !== null ? <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t("modelLimits.runs", { n: row.runCountThisMonth })}</Text> : null}
              {!auth.canChange ? <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t("modelLimits.readOnly")}</Text> : null}
            </View>
          );
        }) : null}
        {state.status === "ready" ? <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18 }}>{t("modelLimits.footnote")}</Text> : null}
      </GlassCard>
    </View>
  );
}
