import { useTheme } from "../../lib/useTheme";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link } from "expo-router";
import { api } from "../../lib/api";
import { radii } from "../../lib/theme";
import { Button } from "../../components/Button";
import { HelmetLogo } from "../../components/HelmetLogo";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { useT, errorMessage } from "../../lib/i18n";


export default function ForgotPasswordScreen() {
  const { colors } = useTheme();
  const t = useT();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!email) {
      setError(t("forgot.validationEmail"));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (e) {
      setError(errorMessage(e, t("forgot.serverError")));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            paddingHorizontal: 24,
            paddingVertical: 48,
            zIndex: 1,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {/* ── Emblem + headline — mirrors .mauth .em from login ── */}
          <View style={{ alignItems: "center", marginBottom: 32 }}>
            <View
              style={{
                width: 96,
                height: 96,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 22,
              }}
            >
              <HelmetLogo size={96} glow={false} />
            </View>

            {/* Screen title — FORGE uppercase SpaceGrotesk, matches .mauth h1 */}
            <Text
              style={{
                fontSize: 26,
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "600",
                color: colors.textPrimary,
                textAlign: "center",
                letterSpacing: 0,
                lineHeight: 30,
                textTransform: "uppercase",
              }}
            >
              {t("forgot.title")}
            </Text>

            {/* Sub-caption — .mauth p */}
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 13.5,
                marginTop: 8,
                fontFamily: "Inter_400Regular",
                textAlign: "center",
                maxWidth: 280,
                lineHeight: 20,
              }}
            >
              {t("forgot.body")}
            </Text>
          </View>

          {!sent ? (
            <View style={{ gap: 12 }}>
              <Input
                icon="mail"
                placeholder={t("auth.email")}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />

              {/* Error banner — molten tint, matches login.tsx error style */}
              {error && (
                <View
                  style={{
                    backgroundColor: colors.surface,
                    borderRadius: radii.sm,
                    padding: 12,
                    borderWidth: 1,
                    borderColor: colors.danger + "40",
                  }}
                >
                  <Text
                    style={{
                      color: colors.danger,
                      fontSize: 12,
                      fontFamily: "Inter_400Regular",
                    }}
                  >
                    {error}
                  </Text>
                </View>
              )}

              {/* "Send reset link" — arc-gradient PILL, full width — .btn-primary .btn-block */}
              <Button
                onPress={handleSubmit}
                loading={loading}
                fullWidth
                iconRight="send"
                style={{ marginTop: 8 }}
              >
                {t("forgot.sendButton")}
              </Button>
            </View>
          ) : (
            /* ── Success state ── */
            <View
              style={{
                alignItems: "center",
                paddingVertical: 16,
                paddingHorizontal: 20,
              }}
            >
              {/* Arc-tinted icon badge */}
              <View
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: radii.lg,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.selected,
                  borderWidth: 1,
                  borderColor: colors.glassBorder,
                  marginBottom: 18,
                  shadowColor: colors.cobaltGlow,
                  shadowOpacity: 0.06,
                  shadowRadius: 6,
                  shadowOffset: { width: 0, height: 0 },
                  elevation: 1,
                }}
              >
                <Icon name="mark_email_read" size={36} color={colors.cobaltGlow} />
              </View>

              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: colors.textPrimary,
                  fontFamily: "SpaceGrotesk_700Bold",
                  marginBottom: 8,
                  letterSpacing: 0,
                  textTransform: "uppercase",
                }}
              >
                {t("forgot.successTitle")}
              </Text>

              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  lineHeight: 21,
                  textAlign: "center",
                  maxWidth: 280,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {t("forgot.successBodyPrefix")}{" "}
                <Text style={{ color: colors.cyanLight }}>{email}</Text>
                {t("forgot.successBodySuffix")}
              </Text>

              <View style={{ height: 24 }} />
              <Button variant="ghost" icon="refresh" onPress={() => setSent(false)}>
                {t("forgot.resend")}
              </Button>
            </View>
          )}

          {/* ── Footer: back to sign in ── */}
          <View
            style={{
              marginTop: 28,
              alignItems: "center",
            }}
          >
            <Text
              style={{
                fontSize: 12,
                color: colors.textMuted,
                fontFamily: "Inter_400Regular",
              }}
            >
              {t("forgot.rememberPassword")}{" "}
              <Link
                href="/(auth)/login"
                style={{
                  color: colors.cyanLight,
                  fontWeight: "600",
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                {t("forgot.backToSignIn")}
              </Link>
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
