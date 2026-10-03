const { withInfoPlist } = require('expo/config-plugins');

function applyGoogleOAuthScheme(infoPlist, clientId) {
  if (!clientId) return infoPlist;
  if (!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must be a native Google OAuth client ID');
  }
  const prefix = clientId.slice(0, -'.apps.googleusercontent.com'.length);
  const scheme = `com.googleusercontent.apps.${prefix}`;
  const entries = infoPlist.CFBundleURLTypes ?? [];
  if (!Array.isArray(entries)) throw new Error('CFBundleURLTypes must be an array');
  if (entries.some(entry => entry.CFBundleURLSchemes?.includes(scheme))) return infoPlist;
  return { ...infoPlist, CFBundleURLTypes: [...entries, { CFBundleURLSchemes: [scheme] }] };
}
module.exports = config => withInfoPlist(config, mod => {
  mod.modResults = applyGoogleOAuthScheme(mod.modResults, process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID);
  return mod;
});
module.exports.applyGoogleOAuthScheme = applyGoogleOAuthScheme;
