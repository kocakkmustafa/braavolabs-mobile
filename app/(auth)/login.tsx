import { useState } from "react";
import { useT } from "../../lib/i18n";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link, useRouter } from "expo-router";
import { useAppStore } from "../../lib/store";
import { api, ApiError } from "../../lib/api";
import { colors } from "../../lib/theme";
import { Button } from "../../components/Button";
import { HelmetLogo } from "../../components/HelmetLogo";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { OAuthButtonRow } from "../../components/OAuthButtonRow";
import { AiDisclosureLink } from "../../components/AiDisclosureLink";
import type {
  AppleResult,
  GoogleResult,
  GithubResult,
} from "../../lib/oauth";

export default function LoginScreen() {
  const t = useT();
  const router = useRouter();
  const setAuth = useAppStore((s) => s.setAuth);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  /** Persist the Braavolabs session payload from any auth response and
   *  navigate to the dashboard. Shared between email/password +
   *  Apple/Google/GitHub flows since they all return the same shape. */
  const completeAuth = (res: {
    token: string;
    refreshToken?: string;
    user: { id: string; email: string; name: string | null };
    tenant?: { id?: string } | null;
  }) => {
    setAuth(
      res.token,
      res.tenant?.id ?? "",
      { id: res.user.id, email: res.user.email, name: res.user.name },
      res.refreshToken,
    );
    router.replace("/(tabs)");
  };

  const handleSubmit = async () => {
    if (!email || !password) {
      setError("Please enter your email and password");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.login(email.trim(), password);
      completeAuth(res);
    } catch (e) {
      const msg =
        e instanceof ApiError
          ? e.status === 401
            ? "Invalid email or password"
            : e.message
          : "Could not reach the server";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleApple = async (r: AppleResult) => {
    setError(null);
    const res = await api.loginWithApple({
      identityToken: r.identityToken,
      fullName: r.fullName,
    });
    completeAuth(res);
  };

  const handleGoogle = async (r: GoogleResult) => {
    setError(null);
    const res = await api.loginWithGoogle({ idToken: r.idToken });
    completeAuth(res);
  };

  const handleGithub = async (r: GithubResult) => {
    setError(null);
    const res = await api.loginWithGithub({
      code: r.code,
      redirectUri: r.redirectUri,
    });
    completeAuth(res);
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
          {/* Logo + heading */}
          <View style={{ alignItems: "center", marginBottom: 36 }}>
            <HelmetLogo size={56} />
            <Text
              style={{
                fontSize: 24,
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "700",
                color: colors.textPrimary,
                marginTop: 18,
                letterSpacing: -0.5,
                textAlign: "center",
              }}
            >
              {t("auth.welcomeBack")}
            </Text>
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 13,
                marginTop: 4,
                fontFamily: "Inter_400Regular",
              }}
            >
              {t("auth.commandCenterSubtitle")}
            </Text>
          </View>

          {/* OAuth providers (Apple first per Guideline 4.8) */}
          <View style={{ marginBottom: 18 }}>
            <OAuthButtonRow
              handlers={{
                onApple: handleApple,
                onGoogle: handleGoogle,
                onGithub: handleGithub,
                onError: (_, msg) => setError(msg),
              }}
            />
          </View>

          {/* Form */}
          <View style={{ gap: 12 }}>
            <Input
              icon="mail"
              placeholder={t("login.emailPlaceholder")}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
            <Input
              icon="lock"
              placeholder={t("login.passwordPlaceholder")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoComplete="password"
              trailing={
                <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={12}>
                  <Icon
                    name={showPassword ? "visibility_off" : "visibility"}
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
              }
            />
            <Link
              href="/(auth)/forgot-password"
              style={{
                color: colors.cyanLight,
                fontSize: 12,
                textAlign: "right",
                fontWeight: "500",
                fontFamily: "Inter_500Medium",
                paddingTop: 4,
                paddingHorizontal: 4,
              }}
            >
              {t("auth.forgotPassword")}
            </Link>

            {error && (
              <View
                style={{
                  backgroundColor: "rgba(248,113,113,0.10)",
                  borderRadius: 12,
                  padding: 12,
                  borderWidth: 1,
                  borderColor: "rgba(248,113,113,0.25)",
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

            <Button
              onPress={handleSubmit}
              loading={loading}
              fullWidth
              iconRight="arrow_forward"
              style={{ marginTop: 8 }}
            >
              {t("auth.signIn")}
            </Button>
          </View>

          <AiDisclosureLink />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Footer */}
      <View
        style={{
          alignItems: "center",
          paddingHorizontal: 24,
          paddingBottom: 36,
        }}
      >
        <Text
          style={{
            fontSize: 12,
            color: colors.textMuted,
            fontFamily: "Inter_400Regular",
          }}
        >
          {t("auth.dontHaveAccount")}{" "}
          <Link
            href="/(auth)/register"
            style={{
              color: colors.cyanLight,
              fontWeight: "600",
              fontFamily: "Inter_600SemiBold",
            }}
          >
            {t("auth.createOne")}
          </Link>
        </Text>
      </View>
    </View>
  );
}
