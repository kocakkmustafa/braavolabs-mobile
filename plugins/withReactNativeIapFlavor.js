/**
 * Expo config plugin — add `missingDimensionStrategy "store", "play"`
 * to android/app/build.gradle defaultConfig.
 *
 * react-native-iap ships with two product flavors (`amazon` /
 * `play`) because the Amazon store needs the Appstore IAP SDK
 * instead of Google Play Billing. The consuming app must pick one,
 * otherwise Gradle bails with "We cannot choose between the
 * following variants of project :react-native-iap" during the
 * runtime classpath resolution.
 *
 * The local android/app/build.gradle carried this fix manually but
 * EAS Build regenerates android/ from the managed config every
 * cloud build, wiping it. This plugin re-applies the line during
 * prebuild, ahead of `./gradlew assembleRelease`.
 *
 * Idempotent — sentinel comment prevents double-application across
 * back-to-back prebuilds.
 */

const { withAppBuildGradle } = require("@expo/config-plugins");

const SENTINEL = "// Braavolabs: react-native-iap flavor pin";
const LINE = `        ${SENTINEL}\n        missingDimensionStrategy "store", "play"`;

module.exports = function withReactNativeIapFlavor(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.contents.includes(SENTINEL)) {
      return mod;
    }
    // Insert just after the versionName line inside defaultConfig {}.
    // The generated template always emits `versionName "1.0.0"` exactly
    // once with that quoting; if Expo changes the template we'll see
    // the missing insert in EAS logs and the plugin needs updating.
    mod.modResults.contents = mod.modResults.contents.replace(
      /(versionName\s+"[^"]+")/,
      `$1\n${LINE}`,
    );
    return mod;
  });
};
