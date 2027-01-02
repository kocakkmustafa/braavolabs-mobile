const path = require("node:path");

// Build switches of features that are not open yet. "1" opens one in this build, any other value leaves it off.
// One older switch is different: EXPO_PUBLIC_OUTBOUND_EMAIL opens with "true" (lib/draftPresentation.ts).
const SWITCHES = [
  "EXPO_PUBLIC_APPROVAL_EXPIRY_HISTORY",
  "EXPO_PUBLIC_APPROVAL_FRAMES",
  "EXPO_PUBLIC_APPROVAL_PUSH_DETAIL",
  "EXPO_PUBLIC_ARTIFACT_REVIEW",
  "EXPO_PUBLIC_ASK_COMPANY",
  "EXPO_PUBLIC_CHAT_CONVERSATIONS",
  "EXPO_PUBLIC_COMPUTER_TARGET",
  "EXPO_PUBLIC_DESTINATION_PROOF",
  "EXPO_PUBLIC_EXTERNAL_AUTOMATION",
  "EXPO_PUBLIC_HOME_WIDGET",
  "EXPO_PUBLIC_LOCK_STATUS",
  "EXPO_PUBLIC_MEMBER_PROVIDER_KEYS",
  "EXPO_PUBLIC_MEMORY_ASK",
  "EXPO_PUBLIC_MEMORY_CONSENT",
  "EXPO_PUBLIC_MEMORY_EDIT",
  "EXPO_PUBLIC_MEMORY_EDIT_RECOVERY",
  "EXPO_PUBLIC_NOTIFICATION_TOOLS",
  "EXPO_PUBLIC_ONY05_SCOPE_STOP",
  "EXPO_PUBLIC_ORDERED_REVIEWS",
  "EXPO_PUBLIC_OUTBOUND_EMAIL",
  "EXPO_PUBLIC_PAIRING_INTAKE",
  "EXPO_PUBLIC_PAIRING_SCAN",
  "EXPO_PUBLIC_PHONE_APPROVAL_SESSIONS",
  "EXPO_PUBLIC_PHONE_PROOF",
  "EXPO_PUBLIC_PLAYBOOKS",
  "EXPO_PUBLIC_PURCHASE_ACCOUNT_TOKEN",
  "EXPO_PUBLIC_RELAY_RECEIPTS",
  "EXPO_PUBLIC_RUN_COST_ATTRIBUTION",
  "EXPO_PUBLIC_RUN_COST_CONSENT",
  "EXPO_PUBLIC_RUN_LOCATION",
  "EXPO_PUBLIC_SCHEDULE_FAILURE_PAUSE",
  "EXPO_PUBLIC_SCHEDULE_LOCATION",
  "EXPO_PUBLIC_SEALED_RELAY",
  "EXPO_PUBLIC_SIGNED_STOP",
  "EXPO_PUBLIC_TEAM_SEATS",
  "EXPO_PUBLIC_TELEGRAM_CHANNEL",
  "EXPO_PUBLIC_TRUSTED_DEVICES",
  "EXPO_PUBLIC_WATCH_DECISIONS",
];
// A switch that was decided for the store build is added here in its own reviewed change.
const RELEASED = [];

// The native part of a feature comes into the build with the same switch as its screens.
const NATIVE = {
  "./plugins/withHomeWidget.cjs": "EXPO_PUBLIC_HOME_WIDGET",
  "./plugins/withLockStatus.cjs": "EXPO_PUBLIC_LOCK_STATUS",
  "./plugins/withPhoneKey.cjs": "EXPO_PUBLIC_PAIRING_INTAKE",
  "./plugins/withWatchStatus.cjs": "EXPO_PUBLIC_WATCH_DECISIONS",
};

function isOn(name) {
  return process.env[name] === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
}

function checkRelease() {
  const { EAS_BUILD_PROFILE, EXPO_PUBLIC_ENV } = process.env;
  const open = SWITCHES.filter((name) => !RELEASED.includes(name) && ![undefined, "", "0"].includes(process.env[name]));
  if (!open.length) return;
  if (EAS_BUILD_PROFILE === "production" || EXPO_PUBLIC_ENV === "production") {
    throw new Error(`A production build must not set ${open.join(", ")}`);
  }
  // A build that does not say what it is could be a store build made by hand.
  if (!["development", "preview"].includes(EXPO_PUBLIC_ENV)) {
    throw new Error(`Set EXPO_PUBLIC_ENV to development or preview to open ${open.join(", ")}`);
  }
}

function withNative(config) {
  if (!Object.values(NATIVE).some(isOn)) return config;
  const plugins = config.plugins.map((plugin) => {
    const name = Array.isArray(plugin) ? NATIVE[plugin[0]] : undefined;
    return name && isOn(name) ? [plugin[0], { ...plugin[1], enabled: true }] : plugin;
  });
  return { ...config, plugins };
}

// EAS file variable for the Android client only. Never supply sender credentials.
// Expo can publish the path in app metadata, so use an ephemeral build path.
function withFirebase(config) {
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
}

module.exports = ({ config }) => {
  checkRelease();
  return withFirebase(withNative(config));
};
module.exports.SWITCHES = SWITCHES;
module.exports.RELEASED = RELEASED;
