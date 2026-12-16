import { describe, expect, it } from "vitest";
import { GITHUB_REDIRECT_URI, validateGithubCallback } from "./githubOAuthCallback";

const base = (over: Partial<Parameters<typeof validateGithubCallback>[0]> = {}) => ({
  redirectUri: GITHUB_REDIRECT_URI,
  url: GITHUB_REDIRECT_URI + "?code=abc&state=s1",
  expectedState: "s1",
  params: { state: "s1", code: "abc" },
  ...over,
});

describe("validateGithubCallback", () => {
  it("accepts the exact redirect address with a code", () => {
    const r = validateGithubCallback(base({ url: `${GITHUB_REDIRECT_URI}?code=abc&state=s1` }));
    expect(r).toEqual({ ok: true, code: "abc" });
  });

  it.each([
    `${GITHUB_REDIRECT_URI}X?code=abc`,
    `${GITHUB_REDIRECT_URI}/extra?code=abc`,
    `${GITHUB_REDIRECT_URI}.evil?code=abc`,
    `${GITHUB_REDIRECT_URI}/`,
  ])("rejects a returned address that only shares the redirect prefix: %s", (url) => {
    const r = validateGithubCallback(base({ url }));
    expect(r.ok).toBe(false);
  });

  it.each(["", "   ", "\t\n"])("rejects an empty or whitespace-only code: %j", (code) => {
    const r = validateGithubCallback(base({ url: GITHUB_REDIRECT_URI + "?state=s1&code=" + encodeURIComponent(code), params: { state: "s1", code } }));
    expect(r.ok).toBe(false);
  });

  it("rejects an error carried in the URL query", () => {
    const r = validateGithubCallback(base({ url: `${GITHUB_REDIRECT_URI}?error=access_denied` }));
    expect(r.ok).toBe(false);
  });

  it("rejects an error carried in the URL fragment", () => {
    const r = validateGithubCallback(base({ url: `${GITHUB_REDIRECT_URI}#error=access_denied` }));
    expect(r.ok).toBe(false);
    const r2 = validateGithubCallback(base({ url: `${GITHUB_REDIRECT_URI}?code=abc#error=access_denied` }));
    expect(r2.ok).toBe(false);
  });

  it("returns a padded code as given, without trimming", () => {
    const r = validateGithubCallback(base({ url: GITHUB_REDIRECT_URI + "?code=%20abc%20&state=s1", params: { state: "s1", code: " abc " } }));
    expect(r).toEqual({ ok: true, code: " abc " });
  });

  it("rejects params.error even when no URL is supplied", () => {
    const r = validateGithubCallback(base({ url: undefined, params: { state: "s1", code: "abc", error: "access_denied" } }));
    expect(r.ok).toBe(false);
  });

  it.each([undefined, ""])("rejects when expectedState is %j and params.state is missing", (expectedState) => {
    const r = validateGithubCallback(base({ expectedState, params: { code: "abc" } }));
    expect(r.ok).toBe(false);
  });
});
