/**
 * Account deletion screen.
 *
 * Required by Apple App Store Guideline 5.1.1(v) — apps that allow
 * account creation must let the user delete their account from inside
 * the app. The web side has DELETE /api/v1/users/me; we drive the same
 * endpoint here, then sign out + clear local state.
 *
 * Two-step confirmation: the user types DELETE in the input, then
 * presses the destructive button. Backend also requires `{confirm:
 * "DELETE"}` in the body, so the input doubles as a server-side guard.
 */

import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { useAppStore } from "../../lib/store";
import { api, ApiError } from "../../lib/api";
import { GlassCard } from "../../components/GlassCard";
import { Input } from "../../components/Input";
import { Icon } from "../../components/Icon";
import { colors } from "../../lib/theme";
import { useT } from "../../lib/i18n";

export default function DeleteAccountScreen() {
  const t = useT();
  const token = useAppStore((s) => s.token);
  const clearAuth = useAppStore((s) => s.clearAuth);
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The placeholder shows a localized confirm word (e.g. "SİL" in
  // Turkish) — accept it as well as the literal "DELETE". The backend
  // always receives the literal `{confirm: "DELETE"}` via api.deleteAccount.
  const localizedConfirm = t("deleteAccount.confirmPlaceholder");
  const typed = confirm.trim();
  const ready = typed === "DELETE" || typed === localizedConfirm;

  const onDelete = async () => {
    if (!ready || !token) return;
    setLoading(true);
    setError(null);
    try {
      await api.deleteAccount(token);
      clearAuth();
      router.replace("/(auth)/login");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete account");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <View style={{ paddingTop: 56, paddingHorizontal: 20, paddingBottom: 32 }}>
        <Pressable onPress={() => router.back()} style={{ marginBottom: 16 }}>
          <Icon name="arrow-back" size={24} color={colors.textSecondary} />
        </Pressable>
        <Text style={{ fontSize: 28, fontWeight: "800", color: colors.textPrimary, marginBottom: 6 }}>
          Delete account
        </Text>
        <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 20, marginBottom: 24 }}>
          This permanently deletes your account, your tenant, every company
          you've built, every pipeline run history, and every credential
          you've stored. The action cannot be undone.
        </Text>

        <GlassCard>
          <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: "600", marginBottom: 8 }}>
            What gets erased
          </Text>
          {[
            "Your sign-in (email, OAuth links, password hash)",
            "Every company, agent, pipeline, run, and audit log",
            "Stored integration credentials (HubSpot, Stripe, LLM keys, …)",
            "Any active subscription will not be auto-cancelled — manage it in your App Store / Play Store account before deleting",
          ].map((line) => (
            <View key={line} style={{ flexDirection: "row", marginBottom: 6 }}>
              <Text style={{ color: colors.textSecondary, marginRight: 8 }}>•</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1, lineHeight: 18 }}>{line}</Text>
            </View>
          ))}
        </GlassCard>

        <View style={{ marginTop: 16 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 6 }}>
            Type <Text style={{ color: colors.danger, fontWeight: "700" }}>DELETE</Text> to confirm
          </Text>
          <Input
            value={confirm}
            onChangeText={setConfirm}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder={t("deleteAccount.confirmPlaceholder")}
          />
        </View>

        {error && (
          <Text style={{ marginTop: 12, color: colors.danger, fontSize: 13 }}>{error}</Text>
        )}

        <Pressable
          onPress={onDelete}
          disabled={!ready || loading}
          style={{
            marginTop: 24,
            paddingVertical: 14,
            borderRadius: 12,
            backgroundColor: ready ? colors.danger : "rgba(255,77,77,0.2)",
            alignItems: "center",
            opacity: loading ? 0.6 : 1,
          }}
        >
          <Text style={{ color: ready ? "#fff" : colors.textFaint, fontSize: 14, fontWeight: "700" }}>
            {loading ? "Deleting…" : "Permanently delete my account"}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
