import { useTheme } from "../../lib/useTheme";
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

import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { api, SessionChangedError } from "../../lib/api";
import { GlassCard } from "../../components/GlassCard";
import { Input } from "../../components/Input";
import { Icon } from "../../components/Icon";
import { showAccountDeletionNotice } from "../../lib/accountDeletionNotice";
import { reauthorizeAppleForDeletion } from "../../lib/oauth";

import { useT, errorMessage } from "../../lib/i18n";

export default function DeleteAccountScreen() {
  const { colors } = useTheme();
  const t = useT();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const clearAuth = useAppStore((s) => s.clearAuth);
  const [draft, setDraft] = useState({ generation: sessionGeneration, text: "" });
  const latest = useRef(draft);
  const pending = useRef<number | null>(null);
  const confirm = draft.generation === sessionGeneration ? draft.text : "";
  const setConfirm = (text: string) => {
    if (getAuthSessionSnapshot().generation !== sessionGeneration || pending.current === sessionGeneration) return;
    latest.current = { generation: sessionGeneration, text };
    setDraft(latest.current);
  };
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setLoading(false);
    setError(null);
  }, [sessionGeneration]);

  // The placeholder shows a localized confirm word (e.g. "SİL" in
  // Turkish) — accept it as well as the literal "DELETE". The backend
  // always receives the literal `{confirm: "DELETE"}` via api.deleteAccount.
  const localizedConfirm = t("deleteAccount.confirmPlaceholder");
  const instruction = t("deleteAccount.typeToConfirm", { word: localizedConfirm });
  const typed = confirm.trim();
  const ready = typed === "DELETE" || typed === localizedConfirm;

  const onDelete = async () => {
    if (!ready || !token) return;
    const session = getAuthSessionSnapshot();
    if (!mounted.current || session.token !== token || session.generation !== sessionGeneration ||
        latest.current !== draft || pending.current === sessionGeneration || loading) return;
    pending.current = sessionGeneration;
    setLoading(true);
    setError(null);
    try {
      // Apple-linked accounts on iOS: ask Apple for a fresh authorization code
      // so the server can revoke Sign in with Apple tokens (F04). A cancelled or
      // unavailable prompt does not block deletion; the server then reports
      // that Apple access must be removed manually.
      let appleAuthorizationCode: string | null = null;
      if (Platform.OS === "ios") {
        const me = await api.me(token).catch(() => null);
        if (!mounted.current || !isAuthSessionCurrent(session)) return;
        if (me?.appleLinked === true) {
          appleAuthorizationCode = await reauthorizeAppleForDeletion();
          if (!mounted.current || !isAuthSessionCurrent(session)) return;
        }
      }
      const result = appleAuthorizationCode
        ? await api.deleteAccount(token, appleAuthorizationCode)
        : await api.deleteAccount(token);
      if (!mounted.current || !isAuthSessionCurrent(session)) return;
      setLoading(false);
      showAccountDeletionNotice(result.appleAccessRemovalRequired === true);
      clearAuth();
      router.replace("/(auth)/login");
    } catch (err) {
      if (!mounted.current || !isAuthSessionCurrent(session) || err instanceof SessionChangedError) return;
      setError(errorMessage(err, t("deleteAccount.error")));
    } finally {
      if (pending.current === sessionGeneration) pending.current = null;
      if (mounted.current && isAuthSessionCurrent(session)) setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior="padding" enabled={Platform.OS === "android"}>
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
      <View style={{ paddingTop: 56, paddingHorizontal: 20, paddingBottom: 32 }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t("common.back")} style={{ marginBottom: 16, minWidth: 44, minHeight: 44, justifyContent: "center" }}>
          <Icon name="arrow-back" size={24} color={colors.textSecondary} />
        </Pressable>
        <Text style={{ fontSize: 28, fontWeight: "800", color: colors.textPrimary, marginBottom: 6 }}>
          {t("settings.deleteAccount")}
        </Text>
        <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 20, marginBottom: 24 }}>
          {t("deleteAccount.warning")}
        </Text>

        <GlassCard>
          <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: "600", marginBottom: 8 }}>
            {t("deleteAccount.whatErased")}
          </Text>
          {[
            t("deleteAccount.bullet1"),
            t("deleteAccount.bullet2"),
            t("deleteAccount.bullet3"),
            t("deleteAccount.bullet4"),
          ].map((line) => (
            <View key={line} style={{ flexDirection: "row", marginBottom: 6 }}>
              <Text style={{ color: colors.textSecondary, marginRight: 8 }}>•</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1, lineHeight: 18 }}>{line}</Text>
            </View>
          ))}
        </GlassCard>

        <View style={{ marginTop: 16 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 6 }}>
            {instruction}
          </Text>
          <Input
            key={sessionGeneration}
            accessibilityLabel={instruction}
            editable={!loading}
            value={confirm}
            onChangeText={setConfirm}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder={t("deleteAccount.confirmPlaceholder")}
          />
        </View>

        {error && (
          <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ marginTop: 12, color: colors.danger, fontSize: 13 }}>{error}</Text>
        )}

        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityState={{ disabled: !ready || loading, busy: loading }}
          disabled={!ready || loading}
          style={{
            marginTop: 24,
            paddingVertical: 14,
            borderRadius: 12,
            backgroundColor: colors.surface,
            borderColor: ready ? colors.danger : colors.glassBorder,
            alignItems: "center",
            opacity: loading ? 0.6 : 1,
          }}
        >
          <Text style={{ color: ready ? colors.danger : colors.textFaint, fontSize: 14, fontWeight: "700" }}>
            {loading ? t("deleteAccount.deleting") : t("deleteAccount.confirmButton")}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}
