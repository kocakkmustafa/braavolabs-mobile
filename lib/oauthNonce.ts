import { base64Decode } from "./companion";

/** Binds a provider response to this device's current login attempt.
 * This only checks correlation: the API still verifies signature/issuer/audience.
 */
export function assertOAuthNonce(idToken: string, expectedNonce: string): void {
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3 || !expectedNonce) throw new Error();
    const encoded = parts[1];
    if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) throw new Error();
    const claims: unknown = JSON.parse(base64Decode(encoded));
    if (!claims || typeof claims !== 'object' || !('nonce' in claims) || claims.nonce !== expectedNonce) {
      throw new Error();
    }
  } catch {
    throw new Error('OAuth response does not match the current sign-in attempt');
  }
}
