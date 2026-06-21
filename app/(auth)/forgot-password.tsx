import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link } from "expo-router";
import { api, ApiError } from "../../lib/api";
import { colors, radii } from "../../lib/theme";
import { Button } from "../../components/Button";
import { HelmetLogo } from "../../components/HelmetLogo";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { useReducedMotion } from "../../lib/useReducedMotion";
import { useT } from "../../lib/i18n";

/**
 * Pulsing halo ring behind the emblem — mirrors the EmblemHalo from
 * login.tsx. Animates scale + opacity on a 5s ease-in-out loop;
 * skipped when the OS reduce-motion flag is set.
 */
function EmblemHalo({ size }: { size: number }) {
  const anim = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, {
          toValue: 1,
          duration: 2500,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(anim, {
          toValue: 0,
          duration: 2500,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim, reduced]);

  const scale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [1.0, 1.12],
  });
  const opacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 0.9],
  });

  const haloSize = size * 1.6;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        width: haloSize,
        height: haloSize,
        top: -(haloSize - size) / 2,
        left: -(haloSize - size) / 2,
        borderRadius: haloSize / 2,
        backgroundColor: "rgba(59,130,246,0.28)",
        transform: [{ scale }],
        opacity,
      }}
    />
  );
}

export default function ForgotPasswordScreen() {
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
      setError(e instanceof ApiError ? e.message : t("forgot.serverError"));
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
              <EmblemHalo size={96} />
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
                letterSpacing: -0.3,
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
                    backgroundColor: "rgba(255,77,77,0.10)",
                    borderRadius: radii.sm,
                    padding: 12,
                    borderWidth: 1,
                    borderColor: "rgba(255,77,77,0.25)",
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
                  backgroundColor: "rgba(59,130,246,0.10)",
                  borderWidth: 1,
                  borderColor: "rgba(59,130,246,0.30)",
                  marginBottom: 18,
                  shadowColor: colors.cobaltGlow,
                  shadowOpacity: 0.22,
                  shadowRadius: 32,
                  shadowOffset: { width: 0, height: 0 },
                  elevation: 6,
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
                  letterSpacing: -0.3,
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
