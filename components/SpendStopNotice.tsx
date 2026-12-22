import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { spendStopOffers } from "../lib/spendStop";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";

/**
 * MOB-06 b: shown on a run the server marked as stopped on a spending limit (`spendStop`). "Raise the limit" appears only
 * when the server names the company limit the phone can raise; it opens that company's screen (LimitRaiseSection has its
 * own review and approval). "End the job" appears only while the run is still stoppable and calls the run screen's own
 * confirmed Stop. Otherwise the notice only says the limit was reached. It performs no write itself.
 */
export function SpendStopNotice({ run, onEnd }: { run: { id?: unknown; status?: unknown; companyId?: unknown; spendStop?: unknown } | null | undefined; onEnd?: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const offers = spendStopOffers(run);
  if (!offers.stopped) return null;
  const companyId = offers.raiseCompanyId;
  const canEnd = offers.canEnd && !!onEnd;
  return (
    <GlassCard style={{ marginBottom: 12, gap: 8 }}>
      <View accessible accessibilityRole="alert" style={{ gap: 4 }}>
        <Text style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14 }}>{t("launch.stopTitle")}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{t("launch.stopBody")}</Text>
        {!companyId && !canEnd ? <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18 }}>{t("launch.stopNoAction")}</Text> : null}
      </View>
      {companyId ? <Button variant="ghost" onPress={() => router.push(`/companies/${encodeURIComponent(companyId)}`)}>{t("launch.raiseAction")}</Button> : null}
      {canEnd ? <Button variant="ghost" onPress={onEnd}>{t("launch.endAction")}</Button> : null}
    </GlassCard>
  );
}
