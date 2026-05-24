/**
 * Expo config plugin — force Kotlin 1.9.25 across every subproject so
 * Compose Compiler 1.5.15 (bundled by expo-modules-core in SDK 52)
 * stops bailing with "requires Kotlin 1.9.25 but you appear to be
 * using 1.9.24" during the cloud build.
 *
 * Why it lives here (and not in `expo-build-properties.android.kotlinVersion`):
 * the build-properties plugin only updates the `ext.kotlinVersion`
 * placeholder in android/build.gradle. React Native 0.76's
 * `libs.versions.toml` still pins the actual Kotlin toolchain plugin
 * to 1.9.24, and the Compose Compiler's runtime check inspects the
 * compiler version directly — bypassing the ext value. The fix is
 * to either:
 *   1. Add a `resolutionStrategy.eachDependency` that forces every
 *      `org.jetbrains.kotlin:*` resolution to 1.9.25, OR
 *   2. Inject `-P plugin:androidx.compose...:suppressKotlinVersionCompatibilityCheck=1.9.24`
 *      into every Kotlin compile task's freeCompilerArgs.
 *
 * Option (1) is the cleaner fix because the actual runtime then
 * matches what Compose expects; we use it here. The injection is
 * idempotent — re-running prebuild keeps the same patched block.
 */

const { withProjectBuildGradle } = require("@expo/config-plugins");

const SENTINEL = "// Braavolabs: force Kotlin 1.9.25";
const PATCH = `
${SENTINEL}
subprojects {
    configurations.all {
        resolutionStrategy.eachDependency { details ->
            if (details.requested.group == "org.jetbrains.kotlin") {
                details.useVersion "1.9.25"
            }
        }
    }
}
`;

module.exports = function withKotlinForceUpgrade(config) {
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.contents.includes(SENTINEL)) {
      // Already patched — keep prebuild idempotent.
      return mod;
    }
    mod.modResults.contents += PATCH;
    return mod;
  });
};
