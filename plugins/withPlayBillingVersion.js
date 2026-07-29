/**
 * Expo config plugin — pin react-native-iap's Google Play Billing
 * client to 8.0.0+.
 *
 * react-native-iap 12.16.4 defaults to `RNIap_playBillingSdkVersion=7.0.0`
 * (see node_modules/react-native-iap/android/gradle.properties). Google
 * Play requires Billing Library 8.0.0+ for all app updates starting
 * 31 Ağustos 2026 (Play Console policy warning, 2026-07-29). There is no
 * expo-build-properties knob for this — the version is read from a
 * gradle.properties key, so we inject it via withGradleProperties, same
 * idiom as the sibling plugins in this folder.
 *
 * EAS Build regenerates android/ from the managed config every cloud
 * build, so a manually-edited gradle.properties would be wiped; this
 * plugin re-applies the override during every prebuild.
 */

const { withGradleProperties } = require("@expo/config-plugins");

const KEY = "RNIap_playBillingSdkVersion";
const VALUE = "8.0.0";

module.exports = function withPlayBillingVersion(config) {
  return withGradleProperties(config, (mod) => {
    mod.modResults = mod.modResults.filter(
      (item) => !(item.type === "property" && item.key === KEY),
    );
    mod.modResults.push({ type: "property", key: KEY, value: VALUE });
    return mod;
  });
};
