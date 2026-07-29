/**
 * Expo config plugin — pin react-native-iap's Google Play Billing
 * client to 8.0.0.
 *
 * Google Play requires Billing Library 8.0.0+ for all app updates from
 * 31 Ağustos 2026 (extension possible to 1 Kasım 2026). react-native-iap
 * 12.16.4 ships 7.0.0 by default.
 *
 * WHY NOT gradle.properties — the first attempt (2026-07-29) FAILED:
 *
 *   react-native-iap/android/build.gradle resolves the version with:
 *     rootProject.ext.has(name) ? rootProject.ext.get(name)
 *                               : project.properties["RNIap_" + name]
 *
 *   Writing RNIap_playBillingSdkVersion=8.0.0 into the ROOT
 *   android/gradle.properties looks right, and the key really does land
 *   there — but Gradle ALSO reads a subproject's own gradle.properties for
 *   that subproject, and node_modules/react-native-iap/android/gradle.properties
 *   pins RNIap_playBillingSdkVersion=7.0.0. The module's own file wins, so
 *   the override never applied and the shipped AAB carried Billing 7.0.0.
 *
 *   Caught by unzipping the artifact and reading base/root/billing.properties.
 *   The config file alone was NOT proof — only the artifact is.
 *
 *   The FIRST branch — rootProject.ext, without the RNIap_ prefix — is
 *   checked before the properties lookup and has no competing source.
 *   That is what this plugin sets.
 *
 * EAS regenerates android/ on every cloud build, so this must be a plugin;
 * a hand-edited build.gradle would be wiped.
 *
 * VERIFY AFTER BUILDING (do not trust the config):
 *   unzip -p <app>.aab base/root/billing.properties   # must say 8.0.0
 */

const { withProjectBuildGradle } = require("@expo/config-plugins");

const MARKER = "ext.playBillingSdkVersion";
const VALUE = "8.0.0";

module.exports = function withPlayBillingVersion(config) {
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") {
      throw new Error(
        "withPlayBillingVersion: root build.gradle is not Groovy — cannot inject ext.",
      );
    }
    if (mod.modResults.contents.includes(MARKER)) {
      return mod; // already applied
    }
    // Top level, NOT inside buildscript{} — this must land on
    // rootProject.ext, which react-native-iap reads first.
    mod.modResults.contents +=
      `\n\n// Play Billing 8.0.0+ zorunluluğu (31 Ağu 2026). react-native-iap\n` +
      `// varsayılanı 7.0.0; rootProject.ext ilk sırada okunduğu için burası kazanır.\n` +
      `${MARKER} = "${VALUE}"\n`;
    return mod;
  });
};
