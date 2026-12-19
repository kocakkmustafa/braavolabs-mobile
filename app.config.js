const path = require("node:path");

// EAS file variable for the Android client only. Never supply sender credentials.
// Expo can publish the path in app metadata, so use an ephemeral build path.
module.exports = ({ config }) => {
  const { EAS_BUILD_PLATFORM, EAS_BUILD_PROFILE, GOOGLE_SERVICES_JSON } = process.env;
  if (EAS_BUILD_PLATFORM === "ios") return config;

  if (GOOGLE_SERVICES_JSON === undefined) {
    // Local evaluation (including EAS CLI before remote secrets resolve) stays usable.
    if (EAS_BUILD_PLATFORM === "android" && EAS_BUILD_PROFILE === "production") {
      throw new Error("Android production requires the GOOGLE_SERVICES_JSON file variable");
    }
    return config;
  }

  const file = GOOGLE_SERVICES_JSON;
  if (!path.isAbsolute(file) || /[\x00-\x1f{}]/.test(file) || file.trim() !== file) {
    throw new Error("GOOGLE_SERVICES_JSON must be an absolute client file path");
  }
  return { ...config, android: { ...config.android, googleServicesFile: file } };
};
