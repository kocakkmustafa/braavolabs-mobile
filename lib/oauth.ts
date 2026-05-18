/**
 * OAuth provider wrappers — Apple, Google, GitHub.
 *
 * Each function returns a normalised `{ provider, token, code, ... }`
 * payload that lib/api.ts forwards to the backend. The backend is the
 * source of truth: it verifies the provider token (Apple JWS, Google
 * ID-token signature, GitHub code exchange) and mints a Braavolabs
 * JWT + refresh token from there. The mobile side never trusts the
 * provider response on its own.
 *
 * Native flows:
 *   - Apple   → `expo-apple-authentication` (native ASAuthorization sheet)
 *   - Google  → `expo-auth-session` (system browser, ID-token response)
 *   - GitHub  → `expo-auth-session` (system browser, code response)
 *
 * Every error is wrapped in a typed `OAuthError` so the UI can show a
 * single banner ("Apple sign-in canceled" / "Network reach failed")
 * rather than spilling raw provider stack traces to the user.
 */

import * as AppleAuthentication from "expo-apple-authentication";
import * as AuthSession from "expo-auth-session";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";

// Required for expo-auth-session on iOS Safari and Android Chrome so
// the auth pop-up dismisses cleanly when the redirect fires.
WebBrowser.maybeCompleteAuthSession();

export type OAuthProvider = "apple" | "google" | "github";

export class OAuthError extends Error {
  constructor(
    public provider: OAuthProvider,
    public code: "canceled" | "unavailable" | "network" | "unknown",
    message: string,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

// ── Apple ────────────────────────────────────────────────────────────

export interface AppleResult {
  provider: "apple";
  identityToken: string;
  /** Apple only returns the user's name on the FIRST authorization. */
  fullName: string | null;
  /** Apple's stable opaque user identifier. */
  userIdentifier: string;
}

export async function signInWithApple(): Promise<AppleResult> {
  if (Platform.OS !== "ios") {
    throw new OAuthError(
      "apple",
      "unavailable",
      "Apple Sign-In is only available on iOS",
    );
  }

  const available = await AppleAuthentication.isAvailableAsync();
  if (!available) {
    throw new OAuthError(
      "apple",
      "unavailable",
      "Apple Sign-In is not available on this device",
    );
  }

  try {
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
    });

    if (!credential.identityToken) {
      throw new OAuthError(
        "apple",
        "unknown",
        "Apple did not return an identity token",
      );
    }

    const fullName = [
      credential.fullName?.givenName,
      credential.fullName?.familyName,
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

    return {
      provider: "apple",
      identityToken: credential.identityToken,
      fullName: fullName || null,
      userIdentifier: credential.user,
    };
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "ERR_REQUEST_CANCELED"
    ) {
      throw new OAuthError("apple", "canceled", "Sign-in canceled");
    }
    throw new OAuthError(
      "apple",
      "unknown",
      err instanceof Error ? err.message : "Apple Sign-In failed",
    );
  }
}

// ── Google ───────────────────────────────────────────────────────────

export interface GoogleResult {
  provider: "google";
  idToken: string;
}

const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const GOOGLE_ANDROID_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID;

/**
 * Google sign-in. Uses the platform-specific OAuth client ID — iOS apps
 * get a "iOS application" type client (no secret), Android apps get an
 * "Android application" type tied to the package name + SHA-1.
 *
 * We request `id_token` directly via the `response_type=id_token` flow
 * so we never have to hold an access-token — the backend verifies the
 * JWS signature against Google's JWKS and pulls the claims it needs.
 */
export async function signInWithGoogle(): Promise<GoogleResult> {
  const clientId =
    Platform.OS === "ios" ? GOOGLE_IOS_CLIENT_ID : GOOGLE_ANDROID_CLIENT_ID;
  if (!clientId) {
    throw new OAuthError(
      "google",
      "unavailable",
      `Google client ID is not configured for ${Platform.OS}`,
    );
  }

  // Reversed-client-id scheme is required by Google's iOS OAuth client
  // (it's how Google's SDK historically routes the callback). For
  // Android we use the standard braavolabs:// scheme.
  const redirectUri =
    Platform.OS === "ios"
      ? AuthSession.makeRedirectUri({
          // iOS uses the iOS client id's "reversed client id" as the URL
          // scheme. We pass `scheme` explicitly; expo-auth-session
          // computes the rest.
          scheme: iosScheme(clientId),
          path: "oauthredirect",
        })
      : AuthSession.makeRedirectUri({ scheme: "braavolabs", path: "oauth/google/callback" });

  const discovery = await AuthSession.fetchDiscoveryAsync(
    "https://accounts.google.com",
  );

  const nonce = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${Date.now()}-${Math.random()}`,
  );

  const request = new AuthSession.AuthRequest({
    clientId,
    scopes: ["openid", "profile", "email"],
    redirectUri,
    responseType: AuthSession.ResponseType.IdToken,
    extraParams: { nonce },
  });

  try {
    const result = await request.promptAsync(discovery);
    if (result.type === "cancel" || result.type === "dismiss") {
      throw new OAuthError("google", "canceled", "Sign-in canceled");
    }
    if (result.type === "error") {
      throw new OAuthError(
        "google",
        "unknown",
        result.error?.message ?? "Google sign-in failed",
      );
    }
    if (result.type !== "success") {
      throw new OAuthError("google", "unknown", "Google sign-in failed");
    }

    const idToken = result.params.id_token;
    if (!idToken) {
      throw new OAuthError(
        "google",
        "unknown",
        "Google did not return an ID token",
      );
    }

    return { provider: "google", idToken };
  } catch (err) {
    if (err instanceof OAuthError) throw err;
    throw new OAuthError(
      "google",
      "unknown",
      err instanceof Error ? err.message : "Google sign-in failed",
    );
  }
}

function iosScheme(googleClientId: string): string {
  // Google's iOS OAuth clients expect a URL scheme that is the client
  // ID reversed, e.g. `123-abc.apps.googleusercontent.com` becomes
  // `com.googleusercontent.apps.123-abc`. We compute it on the fly so
  // the env-var is a single string and there's no risk of drift.
  const stripped = googleClientId.replace(".apps.googleusercontent.com", "");
  return `com.googleusercontent.apps.${stripped}`;
}

// ── GitHub ───────────────────────────────────────────────────────────

export interface GithubResult {
  provider: "github";
  code: string;
  redirectUri: string;
}

const GITHUB_CLIENT_ID = process.env.EXPO_PUBLIC_GITHUB_CLIENT_ID;

/**
 * GitHub sign-in. GitHub doesn't issue ID tokens, so we receive an
 * authorization `code` and forward it (plus the redirect URI we used)
 * to the backend, which then exchanges it for an access token using
 * the client secret it holds in env. The mobile app never sees the
 * GitHub client secret.
 */
export async function signInWithGithub(): Promise<GithubResult> {
  if (!GITHUB_CLIENT_ID) {
    throw new OAuthError(
      "github",
      "unavailable",
      "GitHub client ID is not configured",
    );
  }

  const redirectUri = AuthSession.makeRedirectUri({
    scheme: "braavolabs",
    path: "oauth/github/callback",
  });

  const discovery = {
    authorizationEndpoint: "https://github.com/login/oauth/authorize",
    tokenEndpoint: "https://github.com/login/oauth/access_token",
    revocationEndpoint: `https://github.com/settings/connections/applications/${GITHUB_CLIENT_ID}`,
  };

  const request = new AuthSession.AuthRequest({
    clientId: GITHUB_CLIENT_ID,
    scopes: ["read:user", "user:email"],
    redirectUri,
    responseType: AuthSession.ResponseType.Code,
  });

  try {
    const result = await request.promptAsync(discovery);
    if (result.type === "cancel" || result.type === "dismiss") {
      throw new OAuthError("github", "canceled", "Sign-in canceled");
    }
    if (result.type === "error") {
      throw new OAuthError(
        "github",
        "unknown",
        result.error?.message ?? "GitHub sign-in failed",
      );
    }
    if (result.type !== "success") {
      throw new OAuthError("github", "unknown", "GitHub sign-in failed");
    }

    const code = result.params.code;
    if (!code) {
      throw new OAuthError(
        "github",
        "unknown",
        "GitHub did not return an authorization code",
      );
    }

    return { provider: "github", code, redirectUri };
  } catch (err) {
    if (err instanceof OAuthError) throw err;
    throw new OAuthError(
      "github",
      "unknown",
      err instanceof Error ? err.message : "GitHub sign-in failed",
    );
  }
}

// ── Availability flag (UI uses this to gate buttons) ─────────────────

export const oauthAvailability = {
  /** Apple Sign-In requires iOS 13+. We always render the button on
   *  iOS — the runtime check inside signInWithApple gates it. */
  apple: Platform.OS === "ios",
  /** Google is always shown if the client ID is set. */
  google:
    (Platform.OS === "ios" && !!GOOGLE_IOS_CLIENT_ID) ||
    (Platform.OS === "android" && !!GOOGLE_ANDROID_CLIENT_ID),
  /** GitHub is always shown if the client ID is set. */
  github: !!GITHUB_CLIENT_ID,
};
