import { Modal, ScrollView, Text, View } from "react-native";
import { useT } from "../lib/i18n";
import { reasonKey, type Offer } from "../lib/runCostConsent";
import { runCostCopy } from "../lib/runCostConsentCopy";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

/**
 * MAL-02: the run's cost limit, shown before the run starts. The main line is the verified upper limit or "Unknown"
 * (never a dollar figure for an unknown limit); an unverified task budget is shown apart, labelled not verified.
 * Approving is a separate press and approves exactly this offer.
 */
export function RunCostConsentSheet({ offer, onApprove, onCancel }: { offer: Offer | null; onApprove: () => void; onCancel: () => void }) {
  const { colors } = useTheme();
  useT(); // re-render on a language change
  if (!offer) return null;
  // Only a verified limit is the approved amount. An unverified budget is shown apart and the main line says Unknown.
  const mainLabel = offer.verified ? "labelVerified" : "labelUnbounded";
  const kind = offer.verified ? "Verified" : offer.quote.status === "unverified" ? "Unverified" : "Unbounded";
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onCancel}>
      <View style={{ flex: 1, justifyContent: "center", padding: 20, backgroundColor: "rgba(0,0,0,0.55)" }}>
        <ScrollView accessibilityViewIsModal style={{ flexGrow: 0 }} contentContainerStyle={{ borderRadius: 20, padding: 20, backgroundColor: colors.background }}>
          <Text accessibilityRole="header" style={{ fontFamily: "Inter_600SemiBold", fontSize: 17, color: colors.text1, marginBottom: 12 }}>
            {runCostCopy("title")}
          </Text>
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, color: colors.text3 }}>{runCostCopy(mainLabel)}</Text>
          <Text
            testID="run-cost-amount"
            accessibilityLabel={`${runCostCopy(mainLabel)}: ${offer.amount ?? runCostCopy("unknown")}`}
            style={{ fontFamily: "Inter_600SemiBold", fontSize: 28, color: colors.text1, marginVertical: 4 }}
          >
            {offer.amount ?? runCostCopy("unknown")}
          </Text>
          {offer.budget !== null && (
            <Text testID="run-cost-budget" style={{ fontFamily: "Inter_500Medium", fontSize: 13.5, color: colors.text2, marginBottom: 4 }}>
              {`${runCostCopy("labelUnverified")}: ${offer.budget}`}
            </Text>
          )}
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13.5, color: colors.text2, marginBottom: 8 }}>
            {runCostCopy(`note${kind}`)}
          </Text>
          {offer.reasons.length > 0 && (
            <View style={{ marginBottom: 8 }}>
              <Text style={{ fontFamily: "Inter_500Medium", fontSize: 13, color: colors.text2 }}>{runCostCopy("reasonsHead")}</Text>
              {offer.reasons.map((r) => (
                <Text key={r} style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.text3 }}>
                  {`• ${runCostCopy(`reason.${reasonKey(r)}`)}`}
                </Text>
              ))}
            </View>
          )}
          <View style={{ gap: 8, marginTop: 8 }}>
            <Button onPress={onApprove} fullWidth>{runCostCopy("approve")}</Button>
            <Button variant="ghost" onPress={onCancel} fullWidth>{runCostCopy("cancel")}</Button>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
