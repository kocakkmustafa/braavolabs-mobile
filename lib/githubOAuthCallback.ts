/** Pure validation of the GitHub OAuth deep-link callback (PKCE flow). */

export const GITHUB_REDIRECT_URI = "braavolabs://oauth/github/callback";

export type GithubCallbackFailure = { code: "unavailable" | "unknown"; message: string };

export function isExpectedGithubRedirect(redirectUri: string): boolean {
  return redirectUri === GITHUB_REDIRECT_URI;
}

/** Returns a failure for an unusable redirect address, or null when fine. */
export function checkGithubRedirect(redirectUri: string): GithubCallbackFailure | null {
  return isExpectedGithubRedirect(redirectUri)
    ? null
    : { code: "unavailable", message: "GitHub sign-in is not available in this build" };
}

export interface GithubCallbackInput {
  redirectUri: string;
  expectedState: string | undefined;
  params: Record<string, string> | undefined;
  url?: string | null;
}

/** Validates a successful callback; returns the code or a failure. */
export function validateGithubCallback(
  input: GithubCallbackInput,
): { ok: true; code: string } | { ok: false; failure: GithubCallbackFailure } {
  const fail = (message: string) => ({ ok: false as const, failure: { code: "unknown" as const, message } });
  const params = input.params ?? {};
  if (params.error) return fail("GitHub sign-in failed");
  if (!input.expectedState || params.state !== input.expectedState) {
    return fail("GitHub sign-in response did not match the current sign-in");
  }
  if (input.url) {
    const base = input.url.split(/[?#]/)[0];
    if (base !== input.redirectUri) return fail("GitHub sign-in returned to an unexpected address");
    const hashAt = input.url.indexOf("#");
    const beforeHash = hashAt === -1 ? input.url : input.url.slice(0, hashAt);
    const fragment = hashAt === -1 ? "" : input.url.slice(hashAt + 1);
    const queryAt = beforeHash.indexOf("?");
    const query = queryAt === -1 ? "" : beforeHash.slice(queryAt + 1);
    if (new URLSearchParams(query).has("error") || new URLSearchParams(fragment).has("error")) {
      return fail("GitHub sign-in failed");
    }
  }
  if (!params.code || !params.code.trim()) return fail("GitHub did not return an authorization code");
  return { ok: true, code: params.code };
}
