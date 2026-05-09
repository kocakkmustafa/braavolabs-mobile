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
import { api, ApiError } from "../../lib/api";
import { colors } from "../../lib/theme";
import { Button } from "../../components/Button";
import { HelmetLogo } from "../../components/HelmetLogo";
import { Icon } from "../../components/Icon";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";

export default function LoginScreen() {
  const router = useRouter();
  const setAuth = useAppStore((s) => s.setAuth);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!email || !password) {
      setError("Please enter your email and password");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.login(email.trim(), password);
      setAuth(
        res.token,
        res.tenant?.id ?? "",
        { id: res.user.id, email: res.user.email, name: res.user.name },
        // Persist the refresh token so apiFetch's 401-retry hook can use
        // it. Without this every screen-level 401 forced a re-login.
        (res as { refreshToken?: string }).refreshToken,
      );
      router.replace("/(tabs)");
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
              Welcome back
            </Text>
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 13,
                marginTop: 4,
                fontFamily: "Inter_400Regular",
              }}
            >
              Sign in to your command center
            </Text>
          </View>

          {/* Form */}
          <View style={{ gap: 12 }}>
            <Input
              icon="mail"
              placeholder="Email"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
            <Input
              icon="lock"
              placeholder="Password"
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
              Forgot password?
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
              Sign in
            </Button>
          </View>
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
          Don't have an account?{" "}
          <Link
            href="/(auth)/register"
            style={{
              color: colors.cyanLight,
              fontWeight: "600",
              fontFamily: "Inter_600SemiBold",
            }}
          >
            Create one
          </Link>
        </Text>
      </View>
    </View>
  );
}
