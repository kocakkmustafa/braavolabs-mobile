import { useRevealAboveKeyboard } from "../../lib/useRevealAboveKeyboard";
import { useTheme } from "../../lib/useTheme";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link, useNavigation } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useOpenChat } from "../../lib/openChat";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { api, ApiError, SessionChangedError, type AuthSessionSnapshot } from "../../lib/api";
import { radii } from "../../lib/theme";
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
import { useT, messageForApiStatus } from "../../lib/i18n";


export default function RegisterScreen() {
  const { colors } = useTheme();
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

  const [name, setName] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Default to false — pre-checked consent is a GDPR "dark pattern" and
  // App Store reviewers flag it when the box is the only thing standing
  // between a tap and account creation. Force the user to actively
  // toggle this on after reading the linked Terms + Privacy.
  const [agreed, setAgreed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { openTerms, openPrivacy } = useDisclosureLink(useNavigation());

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
    if (!name || !email || !password || !tenantName) {
      setError(t("register.errAllRequired"));
      return;
    }
    // Basic email-format pre-check so an obviously malformed address is
    // caught client-side instead of bouncing off the backend as a 400.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t("register.errInvalidEmail"));
      return;
    }
    // Mirror the backend's password policy
    // (/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/) so a weak-but-8-char
    // password ("password123") gets an actionable message here rather
    // than a dead-end 400 the user can't diagnose.
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) {
      setError(t("register.errPasswordComplexity"));
      return;
    }
    if (!agreed) {
      setError(t("register.errAcceptTerms"));
      return;
    }
    const session = getAuthSessionSnapshot();
    setLoading(true);
    setError(null);
    try {
      const res = await api.register({
        name: name.trim(),
        tenantName: tenantName.trim(),
        email: email.trim(),
        password,
      });
      completeAuth(res, session);
    } catch (e) {
      if (!canComplete(session) || e instanceof SessionChangedError) return;
      const msg =
        e instanceof ApiError
          ? e.status === 409
            ? t("register.errEmailExists")
            : messageForApiStatus(e.status, e.code)
          : t("register.errServer");
      setError(msg);
    } finally {
      if (canComplete(session)) setLoading(false);
    }
  };

  /** OAuth handlers — gate on the same Terms checkbox so signup
   *  consent is uniform across all 4 paths. */
  const requireConsent = () => {
    if (!agreed) {
      setError(t("register.errAcceptTerms"));
      return false;
    }
    return true;
  };

  const handleApple = async (r: AppleResult) => {
    if (!mounted.current) return;
    if (!requireConsent()) return;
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
    if (!requireConsent()) return;
    const session = getAuthSessionSnapshot();
    setError(null);
    const res = "serverAuthCode" in r
      ? await api.loginWithGoogleCode({ code: r.serverAuthCode })
      : await api.loginWithGoogle({ idToken: r.idToken, nonce: r.nonce });
    completeAuth(res, session);
  };

  const handleGithub = async (r: GithubResult) => {
    if (!mounted.current) return;
    if (!requireConsent()) return;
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

            {/* Headline — .mauth h1 */}
            <Text
              style={{
                fontSize: 30,
                fontFamily: "SpaceGrotesk_700Bold",
                fontWeight: "600",
                color: colors.textPrimary,
                textAlign: "center",
                letterSpacing: 0,
                lineHeight: 32,
                textTransform: "uppercase",
              }}
            >
              {t("register.headline")}
            </Text>

            {/* sub — .mauth p */}
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 13.5,
                marginTop: 8,
                fontFamily: "Inter_400Regular",
                textAlign: "center",
              }}
            >
              {t("register.subtitle")}
            </Text>
          </View>

          {/* ── OAuth providers — Apple required first by Guideline 4.8.
              On signup the Terms checkbox below still gates account
              creation; OAuth handlers re-check it before the API call. ── */}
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

          {/* ── Form fields — .mfield ── */}
          <View {...formSection} style={{ gap: 12 }}>
            <Input
              icon="person"
              accessibilityLabel={t("register.fullName")}
              placeholder={t("register.fullName")}
              value={name}
              onChangeText={setName}
              autoComplete="name"
            />
            <Input
              icon="domain"
              accessibilityLabel={t("register.workspaceName")}
              placeholder={t("register.workspaceName")}
              value={tenantName}
              onChangeText={setTenantName}
            />
            <Input
              icon="mail"
              accessibilityLabel={t("auth.email")}
              placeholder={t("auth.email")}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
            <Input
              icon="lock"
              accessibilityLabel={t("register.passwordHint")}
              placeholder={t("register.passwordHint")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoComplete="new-password"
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

            {/* Terms checkbox — Terms + Privacy links open externally so
                the user can actually read what they're agreeing to.
                Tapping the wrapping text only toggles the box (Apple
                Guideline 3.1.2 + GDPR Art. 7). */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                marginTop: 4,
              }}
            >
              <Pressable
                onPress={() => setAgreed((v) => !v)}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: agreed }}
                accessibilityLabel={t("register.agreeA11y")}
              >
                <Icon
                  name={agreed ? "check_box" : "check_box_outline_blank"}
                  size={20}
                  color={agreed ? colors.text2 : colors.textMuted}
                />
              </Pressable>
              <Text
                style={{
                  flex: 1,
                  fontSize: 12,
                  color: colors.textSecondary,
                  fontFamily: "Inter_400Regular",
                  lineHeight: 18,
                }}
              >
                {t("register.iAgreeTo")}{" "}
                <Text
                  style={{ color: colors.text2, fontWeight: "600" }}
                  accessibilityRole="link"
                  onPress={openTerms}
                >
                  {t("register.terms")}
                </Text>
                {" "}{t("register.and")}{" "}
                <Text
                  style={{ color: colors.text2, fontWeight: "600" }}
                  accessibilityRole="link"
                  onPress={openPrivacy}
                >
                  {t("register.privacyPolicy")}
                </Text>
              </Text>
            </View>

            {/* Error banner — molten tint */}
            {error && (
              <View
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: radii.sm,
                  padding: 12,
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

            {/* "Create workspace" — arc-gradient PILL, full width — .btn-primary .btn-block */}
            <Button
              onPress={handleSubmit}
              loading={loading}
              fullWidth
              iconRight="arrow_forward"
              style={{ marginTop: 8 }}
            >
              {t("register.createWorkspace")}
            </Button>
          </View>

          <Text style={{ marginTop: 18, fontSize: 12, lineHeight: 18, color: colors.textSecondary, fontFamily: "Inter_400Regular", textAlign: "center" }}>
            {t("auth.adultsOnly")}
          </Text>
          <AiDisclosureLink onOpenPrivacy={openPrivacy} />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* ── Footer: sign-in nudge ── */}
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
          {t("register.alreadyOnBraavo")}{" "}
          <Link
            href="/(auth)/login"
            style={{
              color: colors.text2,
              fontWeight: "600",
              fontFamily: "Inter_600SemiBold",
            }}
          >
            {t("auth.signIn")}
          </Link>
        </Text>
      </View>
    </View>
  );
}
