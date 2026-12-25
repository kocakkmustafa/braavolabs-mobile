const { withAppDelegate, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");
const ownBuildFiles = require("./ownBuildFiles.cjs");
const name = "BraavoWidget";
const GROUPS = "com.apple.security.application-groups";
// Apple's list of declared reasons: defaults shared by the app and its extension through an App Group.
const DEFAULTS = "NSPrivacyAccessedAPICategoryUserDefaults";
const SHARED = "1C8F.1";
const groupId = config => "group." + config.ios.bundleIdentifier + ".widget";
const source = file => path.join(__dirname, "../native/home-widget", file);

function configure(project, config, ios) {
  addTarget(project, config, ios);
  ownBuildFiles(project);
}

function addTarget(project, config, ios) {
  const objects = project.hash.project.objects;
  const dir = path.join(ios, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ["HomeWidget.swift", "WidgetBridge.swift", "WidgetBridge.m"]) fs.copyFileSync(source(file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, "WidgetStore.swift"), fs.readFileSync(source("WidgetStore.swift"), "utf8").replace("__WIDGET_GROUP__", groupId(config)));
  // The same bare extension description as the lock screen's.
  fs.copyFileSync(path.join(__dirname, "../native/lock-status/BraavoStatus-Info.plist"), path.join(dir, name + "-Info.plist"));
  fs.writeFileSync(path.join(dir, name + ".entitlements"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>${GROUPS}</key>
<array><string>${groupId(config)}</string></array></dict></plist>`);
  fs.writeFileSync(path.join(dir, "PrivacyInfo.xcprivacy"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>NSPrivacyTracking</key><false/><key>NSPrivacyTrackingDomains</key><array/>
<key>NSPrivacyCollectedDataTypes</key><array/><key>NSPrivacyAccessedAPITypes</key><array><dict>
<key>NSPrivacyAccessedAPIType</key><string>${DEFAULTS}</string>
<key>NSPrivacyAccessedAPITypeReasons</key><array><string>${SHARED}</string></array></dict></array></dict></plist>`);
  const labels = require("../native/home-widget/labels.json");
  const strings = {};
  for (const key of Object.keys(labels.en)) {
    const localizations = {};
    for (const [locale, values] of Object.entries(labels)) {
      localizations[locale] = { stringUnit: { state: "translated", value: values[key] } };
    }
    strings[key] = { extractionState: "manual", localizations };
  }
  fs.writeFileSync(path.join(dir, "Localizable.xcstrings"), JSON.stringify({ sourceLanguage: "en", strings, version: "1.0" }));
  const existing = Object.values(objects.PBXNativeTarget).find(t => t.name?.replaceAll('"', "") === name);
  if (existing) return settings(objects, existing, config);
  const host = project.getFirstTarget().uuid;
  const group = project.getFirstProject().firstProject.mainGroup;
  for (const file of ["WidgetStore.swift", "WidgetBridge.swift", "WidgetBridge.m"]) {
    if (!project.addSourceFile(name + "/" + file, { target: host }, group)) throw new Error("Duplicate home widget source");
  }
  // The Expo template has no target dependencies. xcode only links existing sections.
  objects.PBXContainerItemProxy ??= {};
  objects.PBXTargetDependency ??= {};
  const target = project.addTarget(name, "app_extension", name, config.ios.bundleIdentifier + ".widget");
  project.addBuildPhase([name + "/WidgetStore.swift", name + "/HomeWidget.swift"], "PBXSourcesBuildPhase", "Sources", target.uuid);
  const resource = name + "/Localizable.xcstrings";
  project.addBuildPhase([resource, name + "/PrivacyInfo.xcprivacy"], "PBXResourcesBuildPhase", "Resources", target.uuid);
  for (const ref of Object.values(objects.PBXFileReference)) {
    if (ref.path?.includes(resource)) ref.lastKnownFileType = "text.json.xcstrings";
    if (ref.path?.includes(name + "/PrivacyInfo.xcprivacy")) ref.lastKnownFileType = "text.xml";
  }
  settings(objects, target.pbxNativeTarget, config);
}

function settings(objects, target, config) {
  for (const { value } of objects.XCConfigurationList[target.buildConfigurationList].buildConfigurations) {
    Object.assign(objects.XCBuildConfiguration[value].buildSettings, {
      CODE_SIGN_ENTITLEMENTS: name + "/" + name + ".entitlements",
      APPLICATION_EXTENSION_API_ONLY: "YES",
      IPHONEOS_DEPLOYMENT_TARGET: "17.0",
      SWIFT_VERSION: "5.0",
      TARGETED_DEVICE_FAMILY: "1",
      MARKETING_VERSION: config.version,
      CURRENT_PROJECT_VERSION: config.ios.buildNumber || "1",
    });
  }
}

const CLASS = "class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {\n";
const LOCK = "LockBridge.pushArrived(completionHandler)";
const MINE = "WidgetBridge.pushArrived(completionHandler)";
const PUSH = `${CLASS}  // Braavolabs home widget: a push in the background is the signal to read the count again.
  public override func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    super.application(
      application, didReceiveRemoteNotification: userInfo,
      fetchCompletionHandler: ${MINE})
  }

`;

// The lock screen's receiver may be there already: then both get the same push, one inside the other.
function receivePush(contents) {
  if (contents.includes(MINE)) return contents;
  if (contents.split(LOCK).length === 2) return contents.replace(LOCK, () => `LockBridge.pushArrived(${MINE})`);
  if (contents.split(CLASS).length !== 2 || contents.includes("didReceiveRemoteNotification")) {
    throw new Error("The home widget needs the unmodified Expo 58 AppDelegate.");
  }
  return contents.replace(CLASS, () => PUSH);
}

// Expo writes the app's own privacy file from this part of the config.
function declareShared(config) {
  const manifest = config.ios?.privacyManifests ?? {};
  const types = manifest.NSPrivacyAccessedAPITypes ?? [];
  const reasons = types.find(t => t.NSPrivacyAccessedAPIType === DEFAULTS)?.NSPrivacyAccessedAPITypeReasons ?? [];
  return { ...config, ios: { ...config.ios, privacyManifests: { ...manifest, NSPrivacyAccessedAPITypes: [
    ...types.filter(t => t.NSPrivacyAccessedAPIType !== DEFAULTS),
    { NSPrivacyAccessedAPIType: DEFAULTS, NSPrivacyAccessedAPITypeReasons: Array.from(new Set([...reasons, SHARED])) },
  ] } } };
}

module.exports = (config, options) => {
  if (options?.enabled !== true) return config;
  config = declareShared(config);
  config = withInfoPlist(config, mod => {
    const modes = mod.modResults.UIBackgroundModes ?? [];
    if (!modes.includes("remote-notification")) mod.modResults.UIBackgroundModes = [...modes, "remote-notification"];
    return mod;
  });
  config = withEntitlementsPlist(config, mod => {
    mod.modResults[GROUPS] = Array.from(new Set([...(mod.modResults[GROUPS] ?? []), groupId(mod)]));
    return mod;
  });
  config = withAppDelegate(config, mod => {
    mod.modResults.contents = receivePush(mod.modResults.contents);
    return mod;
  });
  return withXcodeProject(config, mod => {
    configure(mod.modResults, mod, mod.modRequest.platformProjectRoot);
    return mod;
  });
};
module.exports.configure = configure;
module.exports.receivePush = receivePush;
