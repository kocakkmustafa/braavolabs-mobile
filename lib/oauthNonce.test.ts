import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertOAuthNonce } from './oauthNonce';
const token = (claims: unknown) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
describe('provider login attempt nonce binding', () => {
  it('accepts the nonce issued for this attempt', () => expect(() => assertOAuthNonce(token({ nonce: 'fresh-123' }), 'fresh-123')).not.toThrow());
  it.each([{}, { nonce: 'retired-attempt' }, { nonce: 123 }, null, ['fresh-123']])('rejects missing, stale and malformed claims: %j', claims => {
    expect(() => assertOAuthNonce(token(claims), 'fresh-123')).toThrow('current sign-in');
  });
  it.each(['', 'one.two', 'one.bad!.three', 'one.bnVsbA.three'])('rejects malformed JWT: %s', jwt => {
    expect(() => assertOAuthNonce(jwt, 'fresh-123')).toThrow('current sign-in');
  });
  it('rejects an empty expected nonce', () => expect(() => assertOAuthNonce(token({ nonce: '' }), '')).toThrow());
});


afterEach(() => vi.unstubAllGlobals());
describe('native nonce decode portability', () => {
  it('decodes a valid token without atob or Buffer available to the implementation', () => {
    const jwt = token({ nonce: 'fresh-123', name: 'Çağrı' });
    vi.stubGlobal('atob', undefined); vi.stubGlobal('Buffer', undefined);
    expect(() => assertOAuthNonce(jwt, 'fresh-123')).not.toThrow();
  });
});
