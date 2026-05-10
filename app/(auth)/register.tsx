import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link, useRouter } from "expo-router";
import { useAppStore } from "../../lib/store";
import { api, ApiError } from "../../lib/api";
import { colors } from "../../lib/theme";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";

export default function RegisterScreen() {
  const router = useRouter();
  const setAuth = useAppStore((s) => s.setAuth);

  const [name, setName] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
      setAuth(
        res.token,
        res.tenant?.id ?? "",
        { id: res.user.id, email: res.user.email, name: res.user.name },
        // Match login.tsx — persisting refreshToken lets apiFetch's 401
        // retry hook recover the session without forcing re-login.
        (res as { refreshToken?: string }).refreshToken,
      );
      router.replace("/(tabs)");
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

            {/* Terms checkbox */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                marginTop: 4,
              }}
            >
              <Icon
                name={agreed ? "check_box" : "check_box_outline_blank"}
                size={20}
                color={agreed ? colors.cyanLight : colors.textMuted}
              />
              <Text
                style={{
                  flex: 1,
                  fontSize: 12,
                  color: colors.textSecondary,
                  fontFamily: "Inter_400Regular",
                }}
                onPress={() => setAgreed((v) => !v)}
              >
                I agree to the Terms and Privacy Policy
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
                  Sign in
                </Link>
              </Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
