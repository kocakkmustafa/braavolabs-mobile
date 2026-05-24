import { useState } from "react";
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
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { api, ApiError } from "../../lib/api";
import { colors } from "../../lib/theme";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { OAuthButtonRow } from "../../components/OAuthButtonRow";
import { AiDisclosureLink } from "../../components/AiDisclosureLink";
import type {
  AppleResult,
  GoogleResult,
  GithubResult,
} from "../../lib/oauth";
import { useT } from "../../lib/i18n";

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
      setError("All fields are required");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (!agreed) {
      setError("Please accept the Terms and Privacy Policy");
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
            ? "An account with that email already exists"
            : e.message
          : "Could not reach the server";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  /** OAuth handlers — gate on the same Terms checkbox so signup
   *  consent is uniform across all 4 paths. */
  const requireConsent = () => {
    if (!agreed) {
      setError("Please accept the Terms and Privacy Policy");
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
      <BackHeader title="Create account" />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text
            style={{
              color: colors.textMuted,
              fontSize: 13,
              marginBottom: 20,
              fontFamily: "Inter_400Regular",
            }}
          >
            Spin up your sentinel in under a minute.
          </Text>

          {/* OAuth providers — Apple required first by Guideline 4.8.
              On signup the Terms checkbox below still gates account
              creation; OAuth handlers re-check it before the API call. */}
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

          <View style={{ gap: 12 }}>
            <Input
              icon="person"
              placeholder="Full name"
              value={name}
              onChangeText={setName}
            />
            <Input
              icon="domain"
              placeholder="Workspace name"
              value={tenantName}
              onChangeText={setTenantName}
            />
            <Input
              icon="mail"
              placeholder="Email"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Input
              icon="lock"
              placeholder="Password (min 8 chars)"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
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
                accessibilityLabel="Agree to Terms and Privacy Policy"
              >
                <Icon
                  name={agreed ? "check_box" : "check_box_outline_blank"}
                  size={20}
                  color={agreed ? colors.cyanLight : colors.textMuted}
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
                I agree to the{" "}
                <Text
                  style={{ color: colors.cyanLight, fontWeight: "600" }}
                  onPress={() =>
                    openExternalUrl("https://braavolabs.com/terms")
                  }
                >
                  Terms
                </Text>
                {" "}and{" "}
                <Text
                  style={{ color: colors.cyanLight, fontWeight: "600" }}
                  onPress={() =>
                    openExternalUrl("https://braavolabs.com/privacy")
                  }
                >
                  Privacy Policy
                </Text>
              </Text>
            </View>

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
              style={{ marginTop: 12 }}
            >
              Create workspace
            </Button>

            <View
              style={{
                marginTop: 12,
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
                Already on Braavo?{" "}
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

          <AiDisclosureLink />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
