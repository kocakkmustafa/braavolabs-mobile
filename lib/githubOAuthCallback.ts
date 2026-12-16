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
  if (!input.url || !isExpectedGithubRedirect(input.redirectUri) ||
      input.url.split(/[?#]/)[0] !== input.redirectUri) {
    return fail("GitHub sign-in returned to an unexpected address");
  }
  // Expo merges query and fragment into one object, losing duplicates.
  // Verify the original browser return before using the decoded fields.
  const hashAt = input.url.indexOf("#");
  const beforeHash = hashAt === -1 ? input.url : input.url.slice(0, hashAt);
  const fragment = new URLSearchParams(hashAt === -1 ? "" : input.url.slice(hashAt + 1));
  const query = new URLSearchParams(beforeHash.slice(input.redirectUri.length));
  if (query.has("error") || fragment.has("error")) return fail("GitHub sign-in failed");
  for (const key of ["state", "code"]) {
    const values = query.getAll(key);
    if (values.length !== 1 || values[0] !== params[key] || fragment.has(key)) {
      return fail("GitHub sign-in response did not match the current sign-in");
    }
  }
  if (!params.code || !params.code.trim()) return fail("GitHub did not return an authorization code");
  return { ok: true, code: params.code };
}
