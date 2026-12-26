import { useRevealAboveKeyboard } from "../../lib/useRevealAboveKeyboard";
import { useTheme } from "../../lib/useTheme";
import { useEffect, useRef, useState } from "react";
import { useT, messageForApiStatus } from "../../lib/i18n";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Link } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useOpenChat } from "../../lib/openChat";
import { api, ApiError, SessionChangedError, type AuthSessionSnapshot } from "../../lib/api";
import { radii } from "../../lib/theme";
import { Button } from "../../components/Button";
import { HelmetLogo } from "../../components/HelmetLogo";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { OAuthButtonRow } from "../../components/OAuthButtonRow";
import { AiDisclosureLink } from "../../components/AiDisclosureLink";
import { AccountDeletionNotice } from "../../components/AccountDeletionNotice";
import type {
  AppleResult,
  GoogleResult,
  GithubResult,
} from "../../lib/oauth";


export default function LoginScreen() {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const t = useT();
  const { scroll: formScroll, section: formSection } = useRevealAboveKeyboard();
  const openChat = useOpenChat();
  const setAuth = useAppStore((s) => s.setAuth);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const canComplete = (session: AuthSessionSnapshot) => mounted.current && isAuthSessionCurrent(session);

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
  }, session: AuthSessionSnapshot) => {
    if (!canComplete(session)) return;
    setAuth(
      res.token,
      res.tenant?.id ?? "",
      { id: res.user.id, email: res.user.email, name: res.user.name },
      res.refreshToken,
    );
    openChat();
  };

  const handleSubmit = async () => {
    if (!mounted.current) return;
    if (!email || !password) {
      setError(t("login.missingCredentials"));
      return;
    }
    const session = getAuthSessionSnapshot();
    setLoading(true);
    setError(null);
    try {
      const res = await api.login(email.trim(), password);
      completeAuth(res, session);
    } catch (e) {
      if (!canComplete(session) || e instanceof SessionChangedError) return;
      const msg =
        e instanceof ApiError
          ? e.status === 401
            ? t("login.invalidCredentials")
            : messageForApiStatus(e.status, e.code)
          : t("login.serverUnreachable");
      setError(msg);
    } finally {
      if (canComplete(session)) setLoading(false);
    }
  };

  const handleApple = async (r: AppleResult) => {
    if (!mounted.current) return;
    const session = getAuthSessionSnapshot();
    setError(null);
    const res = await api.loginWithApple({
      identityToken: r.identityToken,
      nonce: r.nonce,
      fullName: r.fullName,
    });
    completeAuth(res, session);
  };

  const handleGoogle = async (r: GoogleResult) => {
    if (!mounted.current) return;
    const session = getAuthSessionSnapshot();
    setError(null);
    const res = "serverAuthCode" in r
      ? await api.loginWithGoogleCode({ code: r.serverAuthCode })
      : await api.loginWithGoogle({ idToken: r.idToken, nonce: r.nonce });
    completeAuth(res, session);
  };

  const handleGithub = async (r: GithubResult) => {
    if (!mounted.current) return;
    const session = getAuthSessionSnapshot();
    setError(null);
    const res = await api.loginWithGithub({
      code: r.code,
      redirectUri: r.redirectUri,
      codeVerifier: r.codeVerifier,
    });
    completeAuth(res, session);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <AccountDeletionNotice />
      <MeshBackground />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
      >
        <ScrollView
          {...formScroll}
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            paddingHorizontal: 24,
            paddingVertical: 48,
            zIndex: 1,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {/* ── Emblem + headline ── */}
          <View style={{ alignItems: "center", marginBottom: 28 }}>
            {/* 96 × 96 emblem container with animated halo — matches .mauth .em */}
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

            {/* "Command\nfrom your pocket." — .mauth h1 */}
            <Text
              style={{
                fontSize: 30,
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "600",
                color: colors.textPrimary,
                textAlign: "center",
                letterSpacing: 0,
                lineHeight: 36,
              }}
            >
              {t("login.headline")}
            </Text>

            {/* sub — .mauth p */}
            <Text
              key={Platform.OS === "android" ? `login-subtitle-${fontScale}` : undefined}
              style={{
                color: colors.textSecondary,
                fontSize: 13.5,
                marginTop: 8,
                fontFamily: "Inter_400Regular",
                textAlign: "center",
              }}
            >
              {t("auth.commandCenterSubtitle")}
            </Text>
          </View>

          {/* ── OAuth providers (Apple first per Guideline 4.8) ── */}
          {/* Steel-card styled row — .mauth .oauth */}
          <View style={{ marginBottom: 14 }}>
            <OAuthButtonRow
              handlers={{
                onApple: handleApple,
                onGoogle: handleGoogle,
                onGithub: handleGithub,
                onError: (_, msg) => setError(msg),
              }}
            />
          </View>

          {/* ── Email / Password fields — .mfield ── */}
          <View {...formSection} style={{ gap: 12 }}>
            <Input
              icon="mail"
              accessibilityLabel={t("login.emailPlaceholder")}
              placeholder={t("login.emailPlaceholder")}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
            <Input
              icon="lock"
              accessibilityLabel={t("login.passwordPlaceholder")}
              placeholder={t("login.passwordPlaceholder")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoComplete="password"
              trailing={
                <Pressable
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel={t(showPassword ? "auth.hidePassword" : "auth.showPassword")}
                >
                  <Icon
                    name={showPassword ? "visibility_off" : "visibility"}
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
              }
            />

            {/* Forgot password — arc-bright link, right-aligned */}
            <Link
              key={Platform.OS === "android" ? `login-forgot-${fontScale}` : undefined}
              href="/(auth)/forgot-password"
              style={{
                color: colors.text2,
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

            {/* Error banner — molten tint */}
            {error && (
              <View
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: 12,
                  padding: 14,
                }}
              >
                <Text
                  style={{
                    color: colors.errorTone,
                    fontSize: 13,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {`■ ${error}`}
                </Text>
              </View>
            )}

            {/* "Sign in" — arc-gradient PILL, full width — .btn-primary .btn-block */}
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

          <Text style={{ marginTop: 18, fontSize: 12, lineHeight: 18, color: colors.textSecondary, fontFamily: "Inter_400Regular", textAlign: "center" }}>
            {t("auth.adultsOnly")}
          </Text>
          <AiDisclosureLink />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* ── Footer: sign-up nudge ── */}
      <View
        style={{
          alignItems: "center",
          paddingHorizontal: 24,
          paddingBottom: 36,
        }}
      >
        <Text
          key={Platform.OS === "android" ? `login-footer-${fontScale}` : undefined}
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
              color: colors.text2,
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
