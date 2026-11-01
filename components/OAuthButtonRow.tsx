import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import { FontAwesome } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useTheme } from "../lib/useTheme";
import { useT, messageForOAuthCode, errorMessage } from "../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { SessionChangedError, type AuthSessionSnapshot } from "../lib/api";
import {
  signInWithApple,
  signInWithGoogle,
  signInWithGithub,
  OAuthError,
  oauthAvailability,
  type AppleResult,
  type GoogleResult,
  type GithubResult,
} from "../lib/oauth";

type OAuthHandlers = {
  onApple: (r: AppleResult) => Promise<void>;
  onGoogle: (r: GoogleResult) => Promise<void>;
  onGithub: (r: GithubResult) => Promise<void>;
  onError: (provider: "apple" | "google" | "github", message: string) => void;
};

/**
 * The three OAuth sign-in buttons stacked vertically, optionally with
 * an "or" divider underneath leading into the email/password form.
 *
 * Layout follows Apple's Guideline 4.8: when third-party sign-in
 * options are present, Sign In with Apple must appear first and be at
 * least as prominent as the others. We honour both rules by:
 *   - Mounting the native AppleAuthenticationButton at the top.
 *   - Giving Google + GitHub buttons the same height + corner radius
 *     so visual weight matches.
 *
 * The component runs the native flow + invokes the parent handler so
 * the parent can do its API call + navigation. Errors with code
 * "canceled" are swallowed (user just dismissed the sheet); other
 * errors bubble up via `onError` so the parent renders the standard
 * red banner.
 */
export function OAuthButtonRow({
  handlers,
  showDivider = true,
}: {
  handlers: OAuthHandlers;
  showDivider?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const t = useT();
  const [busy, setBusy] = useState<null | "apple" | "google" | "github">(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const canComplete = (session: AuthSessionSnapshot) => mounted.current && isAuthSessionCurrent(session);
  const showApple = oauthAvailability.apple && Platform.OS === "ios";

  if (!showApple && !oauthAvailability.google && !oauthAvailability.github) return null;

  const wrap = async (
    provider: "apple" | "google" | "github",
    runner: (session: AuthSessionSnapshot) => Promise<void>,
  ) => {
    if (busy || !mounted.current) return;
    const session = getAuthSessionSnapshot();
    setBusy(provider);
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (!canComplete(session)) return;
      await runner(session);
    } catch (e) {
      if (!canComplete(session) || e instanceof SessionChangedError) return;
      if (e instanceof OAuthError) {
        if (e.code === "canceled") {
          // User dismissed the sheet — no-op, no banner.
          return;
        }
        // OAuthError.message is a hardcoded English developer string;
        // map by code to a localized, user-safe banner instead.
        handlers.onError(provider, messageForOAuthCode(e.code));
      } else {
        // Non-OAuthError (e.g. an ApiError thrown by the parent's API
        // call). Map to a localized, user-safe banner — never surface
        // the raw e.message / gateway code.
        handlers.onError(provider, errorMessage(e, t("oauth.signInFailed")));
      }
    } finally {
      if (canComplete(session)) setBusy(null);
    }
  };

  return (
    <View style={{ gap: 10 }}>
      {showApple && (
        <View style={{ height: 50 }}>
          {busy === "apple" ? (
            <View style={[styles.disabledOverlay, { backgroundColor: "#000" }]}>
              <ActivityIndicator color="#fff" />
            </View>
          ) : (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={
                AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
              }
              buttonStyle={
                isDark
                  ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                  : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
              }
              cornerRadius={12}
              style={{ width: "100%", height: 50 }}
              onPress={() =>
                wrap("apple", async (session) => {
                  const result = await signInWithApple();
                  if (!canComplete(session)) return;
                  await handlers.onApple(result);
                })
              }
            />
          )}
        </View>
      )}

      {oauthAvailability.google && (
        <ProviderButton
          label={t("auth.continueWithGoogle")}
          background="#ffffff"
          textColor="#1f1f1f"
          icon={<GoogleGlyph />}
          googleBrand
          loading={busy === "google"}
          onPress={() =>
            wrap("google", async (session) => {
              const result = await signInWithGoogle();
              if (!canComplete(session)) return;
              await handlers.onGoogle(result);
            })
          }
        />
      )}

      {oauthAvailability.github && (
        <ProviderButton
          label={t("auth.continueWithGithub")}
          background="#1f2328"
          textColor="#ffffff"
          icon={<FontAwesome name="github" size={20} color="#ffffff" />}
          loading={busy === "github"}
          onPress={() =>
            wrap("github", async (session) => {
              const result = await signInWithGithub();
              if (!canComplete(session)) return;
              await handlers.onGithub(result);
            })
          }
        />
      )}

      {showDivider && (
        <View style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: colors.outlineVariant }]} />
          <Text style={[styles.dividerText, { color: colors.textMuted }]}>{t("auth.orDivider")}</Text>
          <View style={[styles.dividerLine, { backgroundColor: colors.outlineVariant }]} />
        </View>
      )}
    </View>
  );
}

function ProviderButton({
  label,
  background,
  textColor,
  icon,
  loading,
  onPress,
  googleBrand = false,
}: {
  label: string;
  background: string;
  textColor: string;
  icon: React.ReactNode;
  loading: boolean;
  onPress: () => void;
  googleBrand?: boolean;
}) {
  return (
    <Pressable
      cssInterop={false}
      onPress={onPress}
      disabled={loading}
      style={({ pressed }) => [
        styles.providerButton,
        googleBrand && styles.googleButton,
        { backgroundColor: background, opacity: pressed && !loading ? 0.8 : 1 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <>
          <View style={styles.providerIcon}>{icon}</View>
          <Text
            style={[
              styles.providerLabel,
              googleBrand && styles.googleLabel,
              { color: textColor, fontFamily: googleBrand ? "GoogleSans_500Medium" : "Inter_600SemiBold" },
            ]}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** Google's official, standard-color G on the white sign-in button. */
function GoogleGlyph() {
  return <Image source={require("../assets/google-g.png")} style={styles.googleGlyph} resizeMode="contain" />;
}

const styles = StyleSheet.create({
  providerButton: {
    height: 50,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
    gap: 12,
  },
  googleButton: {
    borderWidth: 1,
    borderColor: "#747775",
    paddingHorizontal: Platform.OS === "ios" ? 16 : 12,
    gap: Platform.OS === "ios" ? 12 : 10,
  },
  providerIcon: {
    width: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  providerLabel: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  googleLabel: {
    fontSize: 14,
    fontWeight: "500",
    lineHeight: 20,
    letterSpacing: 0,
  },
  disabledOverlay: {
    height: 50,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 8,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  dividerText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  googleGlyph: {
    width: 20,
    height: 20,
  },
});
