import { Text, View } from "react-native";
import { drawnLines } from "../lib/bidi";
import { useT } from "../lib/i18n";
import { phoneProofStep, phoneProofText } from "../lib/phoneProofCopy";
import { radii } from "../lib/theme";
import { useTheme } from "../lib/useTheme";
import type { SealedCompanion, SealedView } from "../lib/sealedCompanion";
import { Button } from "./Button";

/** ONY-15: where a sealed session stands on this phone, and the one thing the owner can do next. */
export function SealedCompanionCard({ view, companion }: { view: SealedView; companion: SealedCompanion }) {
  const { colors } = useTheme();
  const t = useT();
  const { step, computer, phone } = view;
  const letters = (label: string, value: string | undefined) => value ? (
    <View style={{ marginTop: 10 }}>
      <Text style={{ color: colors.textFaint, fontFamily: "Inter_400Regular", fontSize: 12 }}>{label}</Text>
      {/* Not selectable: a copy would carry the drawn direction sign. */}
      <Text style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 16, letterSpacing: 1 }}>{drawnLines(value)}</Text>
    </View>
  ) : null;
  const alert = step === "changed" || step === "failed" || step === "locked" || step === "reconnect" || step === "oldServer";
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 8, padding: 12, backgroundColor: colors.surface, borderRadius: radii.sm,
      borderWidth: 1, borderColor: colors.glassBorder }}>
      <Text style={{ color: colors.textMuted, fontFamily: "Inter_400Regular", fontSize: 12.5, lineHeight: 18 }}>{t("sealed.title")}</Text>
      {step === "open" ? null : (
        <Text accessibilityRole={alert ? "alert" : "text"} style={{ marginTop: 8, fontFamily: "Inter_400Regular", fontSize: 14, lineHeight: 20,
          color: alert ? colors.danger : colors.textPrimary }}>
          {step === "loading" ? t("common.loading") : t(`sealed.${step}`, step === "noPhone" ? { step: phoneProofText(phoneProofStep()) } : undefined)}
        </Text>
      )}
      {step === "ask" ? letters(t("sealed.computer"), computer) : null}
      {step === "ask" || step === "announced" ? letters(t("sealed.phone"), phone) : null}
      {step === "ask" ? <View style={{ marginTop: 12 }}><Button variant="primary" onPress={() => { void companion.allow(); }}>{t("sealed.match")}</Button></View> : null}
      {step === "ready" ? <View style={{ marginTop: 12 }}><Button variant="primary" onPress={() => companion.open()}>{t("sealed.sign")}</Button></View> : null}
      {step === "locked" || step === "failed" || step === "announced" || step === "reconnect" || step === "oldServer" ? <View style={{ marginTop: 12 }}><Button variant="ghost" onPress={() => { void companion.retry(); }}>{t("common.retry")}</Button></View> : null}
    </View>
  );
}
