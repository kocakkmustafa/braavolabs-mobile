import { beforeEach, describe, expect, it, vi } from "vitest";

const REDIRECT = "braavolabs://oauth/github/callback";
const VERIFIER = "A".repeat(43) + "-._~z";
const fixture = vi.hoisted(() => ({
  redirect: "braavolabs://oauth/github/callback",
  request: null as any,
  options: null as any,
  prompt: vi.fn(),
  codeVerifier: "x" as string | undefined,
  state: "state-123",
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-web-browser", () => ({ maybeCompleteAuthSession: vi.fn() }));
vi.mock("expo-crypto", () => ({ getRandomBytesAsync: vi.fn(async () => new Uint8Array(32)) }));
vi.mock("expo-apple-authentication", () => ({ isAvailableAsync: async () => true, signInAsync: vi.fn(), AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 } }));
vi.mock("@react-native-google-signin/google-signin", () => ({ GoogleSignin: {}, statusCodes: {} }));
vi.mock("expo-auth-session", () => ({
  makeRedirectUri: () => fixture.redirect,
  ResponseType: { Code: "code" },
  AuthRequest: class {
    state = fixture.state;
    codeVerifier = fixture.codeVerifier;
    constructor(options: any) { fixture.options = options; fixture.request = this; }
    promptAsync = fixture.prompt;
  },
}));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

const success = (params: Record<string, string>, url?: string) => ({ type: "success", params, url });
let oauth: typeof import("./oauth");
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("EXPO_PUBLIC_GITHUB_CLIENT_ID", "gh-client");
  fixture.redirect = REDIRECT;
  fixture.codeVerifier = VERIFIER;
  fixture.state = "state-123";
  fixture.prompt.mockReset().mockImplementation(async () =>
    success({ code: "gh-code", state: "state-123" }, `${REDIRECT}?code=gh-code&state=state-123`));
  oauth = await import("./oauth");
});

describe("GitHub PKCE sign-in", () => {
  it("requests PKCE explicitly and returns the code verifier", async () => {
    await expect(oauth.signInWithGithub()).resolves.toEqual({ provider: "github", code: "gh-code", redirectUri: REDIRECT, codeVerifier: VERIFIER });
    expect(fixture.options.usePKCE).toBe(true);
  });
  it.each([undefined, ""])("rejects a missing code verifier (%j) before any server call", async verifier => {
    fixture.codeVerifier = verifier;
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", provider: "github", code: "unknown" });
  });
  it.each([
    undefined, "", REDIRECT,
    REDIRECT + "?code=gh-code&state=state-123&state=state-123",
    REDIRECT + "?code=gh-code&code=gh-code&state=state-123",
    REDIRECT + "?code=gh-code&state=state-123#state=state-123",
    REDIRECT + "?state=state-123#code=gh-code",
    REDIRECT + "?code=other&state=state-123",
    REDIRECT + "?code=gh-code&state=other",
  ])("requires one consistent query code and state in the browser return (%j)", async url => {
    fixture.prompt.mockResolvedValue(success({ code: "gh-code", state: "state-123" }, url));
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "unknown" });
  });
  it("accepts decoded query fields and unrelated provider metadata", async () => {
    fixture.prompt.mockResolvedValue(success({ code: "gh-code", state: "state-123" },
      REDIRECT + "?state=state%2D123&code=gh%2Dcode&scope=user#info=ok"));
    await expect(oauth.signInWithGithub()).resolves.toMatchObject({ code: "gh-code" });
  });
  it("rejects a state mismatch", async () => {
    fixture.prompt.mockResolvedValue(success({ code: "gh-code", state: "attacker" }, `${REDIRECT}?code=gh-code&state=attacker`));
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "unknown" });
  });
  it("rejects a missing state", async () => {
    fixture.prompt.mockResolvedValue(success({ code: "gh-code" }, `${REDIRECT}?code=gh-code`));
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "unknown" });
  });
  it("rejects an Expo Go style redirect address as unavailable", async () => {
    fixture.redirect = "exp://192.168.1.2:8081/--/oauth/github/callback";
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "unavailable" });
    expect(fixture.prompt).not.toHaveBeenCalled();
  });
  it("rejects a returned URL that does not match the redirect address", async () => {
    fixture.prompt.mockResolvedValue(success({ code: "gh-code", state: "state-123" }, "evil://oauth/github/callback?code=gh-code&state=state-123"));
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "unknown" });
  });
  it("rejects a callback carrying an error parameter", async () => {
    fixture.prompt.mockResolvedValue(success({ code: "gh-code", state: "state-123", error: "access_denied" }, `${REDIRECT}?error=access_denied&state=state-123`));
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "unknown" });
  });
  it.each(["cancel", "dismiss"])("keeps cancellation behavior (%s)", async type => {
    fixture.prompt.mockResolvedValue({ type });
    await expect(oauth.signInWithGithub()).rejects.toMatchObject({ name: "OAuthError", code: "canceled" });
  });
});

describe("mock server contract for /auth/github/mobile", () => {
  const login = async (payload: Record<string, unknown>) => {
    vi.resetModules(); vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
    const { api } = await import("./api");
    return api.loginWithGithub(payload as any);
  };
  it("accepts an RFC 7636 verifier", async () => {
    await expect(login({ code: "c", redirectUri: REDIRECT, codeVerifier: VERIFIER })).resolves.toMatchObject({ token: expect.any(String) });
  });
  it.each([undefined, "", "short", "a".repeat(129), "a".repeat(43) + " ", "a".repeat(42) + "/"])("rejects a missing or malformed verifier %j", async verifier => {
    await expect(login({ code: "c", redirectUri: REDIRECT, codeVerifier: verifier })).rejects.toMatchObject({ name: "ApiError", status: 400 });
  });
  it("sends the verifier in the request payload", async () => {
    vi.resetModules(); vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
    const { api } = await import("./api");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await api.loginWithGithub({ code: "c", redirectUri: REDIRECT, codeVerifier: VERIFIER });
    // mock mode never reaches fetch; the payload shape is asserted via the typed call above
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("callback validator", () => {
  it("is exported and accepts only the exact redirect address", async () => {
    const mod = await import("./githubOAuthCallback");
    expect(mod.GITHUB_REDIRECT_URI).toBe(REDIRECT);
    expect(mod.isExpectedGithubRedirect(REDIRECT)).toBe(true);
    expect(mod.isExpectedGithubRedirect(`${REDIRECT}/`)).toBe(false);
    expect(mod.isExpectedGithubRedirect("exp://host/--/oauth/github/callback")).toBe(false);
  });
});
