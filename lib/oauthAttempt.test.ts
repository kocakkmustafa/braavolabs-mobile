import { beforeEach, describe, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ nonce: 'ab'.repeat(32), responseNonce: 'ab'.repeat(32), os: 'ios', request: null as any, apple: vi.fn(), prompt: vi.fn(), nativeSignIn: vi.fn(), signOut: vi.fn(), configure: vi.fn(), playServices: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { get OS() { return fixture.os; } } }));
vi.mock('expo-web-browser', () => ({ maybeCompleteAuthSession: vi.fn() }));
vi.mock('expo-crypto', () => ({ getRandomBytesAsync: vi.fn(async () => new Uint8Array(32).fill(171)) }));
vi.mock('expo-apple-authentication', () => ({ isAvailableAsync: async () => true, signInAsync: fixture.apple, AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 } }));
vi.mock('expo-auth-session', () => ({ makeRedirectUri: () => 'test://callback', fetchDiscoveryAsync: async () => ({}), ResponseType: { IdToken: 'id_token' }, AuthRequest: class { constructor(options: any) { fixture.request = options; } promptAsync = fixture.prompt; } }));
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { signIn: fixture.nativeSignIn, signOut: fixture.signOut, configure: fixture.configure, hasPlayServices: fixture.playServices }, statusCodes: { SIGN_IN_CANCELLED: 'CANCELLED', PLAY_SERVICES_NOT_AVAILABLE: 'NO_PLAY' } }));
const jwt = (nonce: string) => `e30.${Buffer.from(JSON.stringify({ nonce })).toString('base64url')}.signature`;
beforeEach(() => {
  vi.resetModules(); vi.stubEnv('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', 'test.apps.googleusercontent.com');
  fixture.responseNonce = fixture.nonce; fixture.os = 'ios'; vi.stubEnv('EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID', 'test.apps.googleusercontent.com'); vi.stubEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', ''); fixture.signOut.mockReset().mockResolvedValue(null); fixture.playServices.mockReset().mockResolvedValue(true); fixture.nativeSignIn.mockReset().mockResolvedValue({ type: 'success', data: { serverAuthCode: 'single-use-code' } }); fixture.prompt.mockClear();
  fixture.apple.mockImplementation(async () => ({ identityToken: jwt(fixture.responseNonce), user: 'user', fullName: {} }));
  fixture.prompt.mockImplementation(async () => ({ type: 'success', params: { id_token: jwt(fixture.responseNonce) } }));
});
describe('actual provider wrapper response binding', () => {
  it('Apple sends unpredictable nonce and accepts only matching response', async () => {
    const oauth = await import('./oauth');
    await expect(oauth.signInWithApple()).resolves.toMatchObject({ provider: 'apple' });
    expect(fixture.apple).toHaveBeenLastCalledWith(expect.objectContaining({ nonce: fixture.nonce }));
  });
  it('Google sends unpredictable nonce and accepts matching response', async () => {
    const oauth = await import('./oauth');
    await expect(oauth.signInWithGoogle()).resolves.toMatchObject({ provider: 'google' });
    expect(fixture.request.extraParams.nonce).toBe(fixture.nonce);
    expect(fixture.request.usePKCE).toBe(false);
  });
  it.each(['apple', 'google'] as const)('%s rejects a response from another attempt', async provider => {
    fixture.responseNonce = 'retired-request';
    const oauth = await import('./oauth');
    await expect(provider === 'apple' ? oauth.signInWithApple() : oauth.signInWithGoogle()).rejects.toMatchObject({ name: 'OAuthError', provider, message: expect.stringContaining('current sign-in') });
  });
});


describe('Google Android native single-use authorization-code flow', () => {
  it('requires the server client configuration before opening native UI', async () => {
    fixture.os = 'android';
    const oauth = await import('./oauth');
    await expect(oauth.signInWithGoogle()).rejects.toMatchObject({ code: 'unavailable' });
    expect(fixture.nativeSignIn).not.toHaveBeenCalled();
  });
  it('uses native code, never a browser callback, and retires SDK identity', async () => {
    fixture.os = 'android'; vi.stubEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'web.apps.googleusercontent.com');
    const oauth = await import('./oauth');
    await expect(oauth.signInWithGoogle()).resolves.toEqual({ provider: 'google', serverAuthCode: 'single-use-code' });
    expect(fixture.configure).toHaveBeenLastCalledWith({ webClientId: 'web.apps.googleusercontent.com', offlineAccess: true });
    expect(fixture.prompt).not.toHaveBeenCalled();
    expect(fixture.signOut).toHaveBeenCalledTimes(2);
  });
  it.each([{ type: 'cancelled', data: null }, { type: 'success', data: { serverAuthCode: null } }])('rejects cancellation/no-code without a credential result: %j', async result => {
    fixture.os = 'android'; vi.stubEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'web.apps.googleusercontent.com'); fixture.nativeSignIn.mockResolvedValue(result);
    const oauth = await import('./oauth');
    await expect(oauth.signInWithGoogle()).rejects.toMatchObject({ name: 'OAuthError' });
    expect(fixture.signOut).toHaveBeenCalledTimes(2);
  });
  it('keeps another native attempt out until SDK cleanup completes', async () => {
    fixture.os = 'android'; vi.stubEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'web.apps.googleusercontent.com');
    let finish!: (result: unknown) => void; fixture.nativeSignIn.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const oauth = await import('./oauth');
    const first = oauth.signInWithGoogle();
    await vi.waitFor(() => expect(fixture.nativeSignIn).toHaveBeenCalled());
    await expect(oauth.signInWithGoogle()).rejects.toMatchObject({ code: 'canceled' });
    finish({ type: 'success', data: { serverAuthCode: 'first-code' } });
    await expect(first).resolves.toMatchObject({ serverAuthCode: 'first-code' });
    expect(fixture.nativeSignIn).toHaveBeenCalledTimes(1);
  });
});
