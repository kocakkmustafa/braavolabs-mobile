import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const require = createRequire(import.meta.url);
const { applyGoogleOAuthScheme } = require('../plugins/withGoogleOAuthScheme.cjs');
const app = JSON.parse(readFileSync('app.json', 'utf8')).expo;
describe('configured Google iOS callback native registration', () => {
  it('registers the plugin in the actual native generation config', () => expect(app.plugins).toContain('./plugins/withGoogleOAuthScheme.cjs'));
  it('preserves existing application schemes and other plist entries', () => {
    const original = { CFBundleURLTypes: [{ CFBundleURLName: 'app', CFBundleURLSchemes: ['braavolabs'] }], CFBundleName: 'Braavolabs' };
    const result = applyGoogleOAuthScheme(original, '123-example.apps.googleusercontent.com');
    expect(result.CFBundleURLTypes).toEqual([...original.CFBundleURLTypes, { CFBundleURLSchemes: ['com.googleusercontent.apps.123-example'] }]);
    expect(result.CFBundleName).toBe('Braavolabs');
    expect(original.CFBundleURLTypes).toHaveLength(1);
    expect(applyGoogleOAuthScheme(result, '123-example.apps.googleusercontent.com')).toEqual(result);
  });
  it('leaves Google unconfigured builds unchanged', () => expect(applyGoogleOAuthScheme({}, undefined)).toEqual({}));
  it.each(['https://bad', 'client', '.apps.googleusercontent.com', 'bad.apps.googleusercontent.com.attacker'])('rejects malformed config %s', id => expect(() => applyGoogleOAuthScheme({}, id)).toThrow());
});
