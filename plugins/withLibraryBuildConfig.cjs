const { withGradleProperties } = require('expo/config-plugins');

// AGP 9 no longer generates BuildConfig for library modules by default, but
// expo-iap 4.x (ExpoIapLog.kt) still reads BuildConfig.DEBUG. Restore the old default.
const KEY = 'android.defaults.buildfeatures.buildconfig';

function applyLibraryBuildConfig(properties) {
  const rest = properties.filter((item) => !(item.type === 'property' && item.key === KEY));
  return [...rest, { type: 'property', key: KEY, value: 'true' }];
}

function withLibraryBuildConfig(config) {
  return withGradleProperties(config, (mod) => {
    mod.modResults = applyLibraryBuildConfig(mod.modResults);
    return mod;
  });
}

module.exports = withLibraryBuildConfig;
module.exports.applyLibraryBuildConfig = applyLibraryBuildConfig;
