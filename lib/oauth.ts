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
 *   - Google  → iOS `expo-auth-session` ID token; Android native SDK single-use server code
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
import { assertOAuthNonce } from "./oauthNonce";
import { checkGithubRedirect, validateGithubCallback } from "./githubOAuthCallback";

async function createLoginNonce(): Promise<string> {
  return Array.from(await Crypto.getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, "0")).join("");
}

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
  nonce: string;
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
    const nonce = await createLoginNonce();
    const credential = await AppleAuthentication.signInAsync({
      nonce,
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

    assertOAuthNonce(credential.identityToken, nonce);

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
      nonce,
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

export type GoogleResult =
  | { provider: "google"; idToken: string; nonce: string }
  | { provider: "google"; serverAuthCode: string };

const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
let nativeGoogleLoginInFlight = false;

const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

/**
 * Google sign-in. iOS uses its native OAuth client ID — iOS apps
 * get an "iOS application" type client (no secret). Android uses its
 * package/certificate registration and the server web client ID.
 *
 * We request `id_token` directly via the `response_type=id_token` flow
 * so we never have to hold an access-token — the backend verifies the
 * JWS signature against Google's JWKS and pulls the claims it needs.
 */
export async function signInWithGoogle(): Promise<GoogleResult> {
  if (Platform.OS === "android") {
    if (!GOOGLE_WEB_CLIENT_ID) throw new OAuthError("google", "unavailable", "Google server client ID is not configured");
    if (nativeGoogleLoginInFlight) throw new OAuthError("google", "canceled", "Sign-in already in progress");
    nativeGoogleLoginInFlight = true;
    let google: typeof import("@react-native-google-signin/google-signin") | undefined;
    try {
      google = await import("@react-native-google-signin/google-signin");
      google.GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID, offlineAccess: true });
      await google.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // Never silently reuse the previous account on this device. signOut only
      // clears local SDK state; it does not revoke the user's Google account.
      await google.GoogleSignin.signOut();
      const response = await google.GoogleSignin.signIn();
      if (response.type === "cancelled") throw new OAuthError("google", "canceled", "Sign-in canceled");
      const code = response.data.serverAuthCode;
      if (!code) throw new OAuthError("google", "unknown", "Google did not return a server authorization code");
      return { provider: "google", serverAuthCode: code };
    } catch (error) {
      if (error instanceof OAuthError) throw error;
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      throw new OAuthError("google", code === google?.statusCodes.SIGN_IN_CANCELLED ? "canceled"
        : code === google?.statusCodes.PLAY_SERVICES_NOT_AVAILABLE ? "unavailable" : "unknown", "Google native sign-in failed");
    } finally {
      // Retire local SDK state before another native attempt can acquire the
      // single-flight gate; the server auth code remains single-use server-side.
      try { await google?.GoogleSignin.signOut(); } catch {}
      nativeGoogleLoginInFlight = false;
    }
  }
  if (Platform.OS !== "ios") throw new OAuthError("google", "unavailable", "Native Google sign-in requires iOS or Android");
  const clientId = GOOGLE_IOS_CLIENT_ID;
  if (!clientId) {
    throw new OAuthError(
      "google",
      "unavailable",
      `Google client ID is not configured for ${Platform.OS}`,
    );
  }

  // Reversed-client-id scheme is required by Google's iOS OAuth client
  // (it's how Google's SDK historically routes the callback). For
  // Android uses the native SDK above, without a custom browser callback.
  const redirectUri = AuthSession.makeRedirectUri({
    scheme: iosScheme(clientId),
    path: "oauthredirect",
  });

  const discovery = await AuthSession.fetchDiscoveryAsync(
    "https://accounts.google.com",
  );

  const nonce = await createLoginNonce();

  const request = new AuthSession.AuthRequest({
    clientId,
    scopes: ["openid", "profile", "email"],
    redirectUri,
    responseType: AuthSession.ResponseType.IdToken,
    // Expo Google provider disables PKCE for implicit ID-token responses.
    // Request state and the independently generated nonce bind this flow.
    usePKCE: false,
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

    assertOAuthNonce(idToken, nonce);
    return { provider: "google", idToken, nonce };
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
  /** PKCE verifier (RFC 7636) the server must forward to GitHub. */
  codeVerifier: string;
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
  const badRedirect = checkGithubRedirect(redirectUri);
  if (badRedirect) throw new OAuthError("github", badRedirect.code, badRedirect.message);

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
    usePKCE: true,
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

    const checked = validateGithubCallback({
      redirectUri,
      expectedState: request.state,
      params: result.params,
      url: (result as { url?: string }).url,
    });
    if (!checked.ok) {
      throw new OAuthError("github", checked.failure.code, checked.failure.message);
    }
    const code = checked.code;
    const codeVerifier = request.codeVerifier;
    if (!codeVerifier) {
      throw new OAuthError("github", "unknown", "GitHub sign-in could not create a PKCE verifier");
    }

    return { provider: "github", code, redirectUri, codeVerifier };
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
    (Platform.OS === "android" && !!GOOGLE_WEB_CLIENT_ID),
  /** GitHub is always shown if the client ID is set. */
  github: !!GITHUB_CLIENT_ID,
};

/**
 * Fresh Sign in with Apple authorization code for account deletion (F04).
 * The server exchanges it once to revoke the account's Apple tokens. Requests
 * no name/email scopes. Returns null when Apple Sign-In is unavailable or the
 * user cancels; deletion still proceeds and the server then reports that the
 * user must remove Apple access in Settings.
 */
export async function reauthorizeAppleForDeletion(): Promise<string | null> {
  if (Platform.OS !== "ios") return null;
  try {
    if (!(await AppleAuthentication.isAvailableAsync())) return null;
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    return typeof credential.authorizationCode === "string" && credential.authorizationCode ? credential.authorizationCode : null;
  } catch {
    return null;
  }
}
