import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link } from "expo-router";
import { api, ApiError } from "../../lib/api";
import { colors } from "../../lib/theme";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";

export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!email) {
      setError("Please enter your email");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not reach the server");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title="Reset password" />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}
          keyboardShouldPersistTaps="handled"
        >
          {!sent ? (
            <>
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: 13,
                  marginBottom: 20,
                  lineHeight: 21,
                  fontFamily: "Inter_400Regular",
                }}
              >
                Enter the email tied to your workspace. We'll send a reset link
                in a few seconds.
              </Text>

              <Input
                icon="mail"
                placeholder="Email"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />

              {error && (
                <Text
                  style={{
                    color: colors.danger,
                    fontSize: 12,
                    marginTop: 12,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {error}
                </Text>
              )}

              <View style={{ height: 16 }} />
              <Button onPress={handleSubmit} loading={loading} fullWidth icon="send">
                Send reset link
              </Button>
            </>
          ) : (
            <View
              style={{
                alignItems: "center",
                paddingVertical: 40,
                paddingHorizontal: 20,
              }}
            >
              <View
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 22,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "rgba(59,130,246,0.10)",
                  borderWidth: 1,
                  borderColor: "rgba(59,130,246,0.30)",
                  marginBottom: 18,
                  shadowColor: colors.success,
                  shadowOpacity: 0.18,
                  shadowRadius: 32,
                  shadowOffset: { width: 0, height: 0 },
                  elevation: 6,
                }}
              >
                <Icon name="mark_email_read" size={36} color={colors.success} />
              </View>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: colors.textPrimary,
                  fontFamily: "SpaceGrotesk_700Bold",
                  marginBottom: 8,
                  letterSpacing: -0.3,
                }}
              >
                Check your inbox
              </Text>
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: 13,
                  lineHeight: 21,
                  textAlign: "center",
                  maxWidth: 280,
                  fontFamily: "Inter_400Regular",
                }}
              >
                We sent a reset link to{" "}
                <Text style={{ color: colors.cyanLight }}>{email}</Text>. It expires
                in 30 minutes.
              </Text>
              <View style={{ height: 24 }} />
              <Button variant="ghost" icon="refresh" onPress={() => setSent(false)}>
                Resend link
              </Button>
            </View>
          )}

          <View
            style={{
              marginTop: 24,
              alignItems: "center",
            }}
          >
            <Link
              href="/(auth)/login"
              style={{
                color: colors.cyanLight,
                fontSize: 13,
                fontWeight: "600",
                fontFamily: "Inter_600SemiBold",
              }}
            >
              ← Back to sign in
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
