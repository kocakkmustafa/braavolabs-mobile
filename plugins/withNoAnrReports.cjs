const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

// Android keeps past "app not responding" records itself and the crash SDK sends the latest one at its next start,
// also one from before the person said yes. The app cannot delete them, so this kind of report stays off.
module.exports = config => withAndroidManifest(config, mod => {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, "io.sentry.anr.enable", "false");
  return mod;
});
