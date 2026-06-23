import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link, useRouter } from "expo-router";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { api, ApiError } from "../../lib/api";
import { colors, radii } from "../../lib/theme";
import { Button } from "../../components/Button";
import { HelmetLogo } from "../../components/HelmetLogo";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { OAuthButtonRow } from "../../components/OAuthButtonRow";
import { AiDisclosureLink } from "../../components/AiDisclosureLink";
import { useReducedMotion } from "../../lib/useReducedMotion";
import type {
  AppleResult,
  GoogleResult,
  GithubResult,
} from "../../lib/oauth";
import { useT, messageForApiStatus } from "../../lib/i18n";

/**
 * Pulsing halo ring behind the emblem — matches `.mauth .em .halo`
 * from forge-mobile.css. Animates scale + opacity on a 5s ease-in-out
 * loop; skipped when the OS reduce-motion flag is set.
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

export default function RegisterScreen() {
  const t = useT();
  const router = useRouter();
  const setAuth = useAppStore((s) => s.setAuth);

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
    setLoading(true);
    setError(null);
    try {
      const res = await api.register({
        name: name.trim(),
        tenantName: tenantName.trim(),
        email: email.trim(),
        password,
      });
      completeAuth(res);
    } catch (e) {
      const msg =
        e instanceof ApiError
          ? e.status === 409
            ? t("register.errEmailExists")
            : messageForApiStatus(e.status)
          : t("register.errServer");
      setError(msg);
    } finally {
      setLoading(false);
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
    if (!requireConsent()) return;
    setError(null);
    const res = await api.loginWithApple({
      identityToken: r.identityToken,
      fullName: r.fullName,
    });
    completeAuth(res);
  };

  const handleGoogle = async (r: GoogleResult) => {
    if (!requireConsent()) return;
    setError(null);
    const res = await api.loginWithGoogle({ idToken: r.idToken });
    completeAuth(res);
  };

  const handleGithub = async (r: GithubResult) => {
    if (!requireConsent()) return;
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
              <EmblemHalo size={96} />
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
                letterSpacing: -0.3,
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
          <View style={{ gap: 12 }}>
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
                <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={12}>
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
                  color={agreed ? colors.cobaltGlow : colors.textMuted}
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
                  style={{ color: colors.cyanLight, fontWeight: "600" }}
                  onPress={() =>
                    openExternalUrl("https://braavolabs.com/terms")
                  }
                >
                  {t("register.terms")}
                </Text>
                {" "}{t("register.and")}{" "}
                <Text
                  style={{ color: colors.cyanLight, fontWeight: "600" }}
                  onPress={() =>
                    openExternalUrl("https://braavolabs.com/privacy")
                  }
                >
                  {t("register.privacyPolicy")}
                </Text>
              </Text>
            </View>

            {/* Error banner — molten tint */}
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

          <AiDisclosureLink />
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
              color: colors.cyanLight,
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
