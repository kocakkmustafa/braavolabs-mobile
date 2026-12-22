const { withProjectBuildGradle } = require('expo/config-plugins');

// AGP 9 no longer generates BuildConfig for library modules by default and rejects the
// old global default property, but expo-iap 4.x (ExpoIapLog.kt) still reads
// BuildConfig.DEBUG. Enable BuildConfig for that one library only.
const BEGIN = '// @generated begin braavo-expo-iap-buildconfig';
const END = '// @generated end braavo-expo-iap-buildconfig';
const BLOCK = `${BEGIN}
subprojects { sp ->
  if (sp.name == 'expo-iap') {
    sp.plugins.withId('com.android.library') {
      sp.android.buildFeatures.buildConfig = true
    }
  }
}
${END}`;

function applyLibraryBuildConfig(contents) {
  const begins = contents.split(BEGIN).length - 1;
  const ends = contents.split(END).length - 1;
  if (begins !== ends || begins > 1) {
    throw new Error('expo-iap BuildConfig block has malformed or duplicate markers.');
  }
  if (begins === 1) {
    const start = contents.indexOf(BEGIN);
    const stop = contents.indexOf(END);
    if (stop < start) throw new Error('expo-iap BuildConfig block has malformed or duplicate markers.');
    return contents.slice(0, start) + BLOCK + contents.slice(stop + END.length);
  }
  return `${contents.replace(/\s*$/, '')}\n\n${BLOCK}\n`;
}

function withLibraryBuildConfig(config) {
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('expo-iap BuildConfig fix requires the Groovy root build.gradle.');
    }
    mod.modResults.contents = applyLibraryBuildConfig(mod.modResults.contents);
    return mod;
  });
}

module.exports = withLibraryBuildConfig;
module.exports.applyLibraryBuildConfig = applyLibraryBuildConfig;
