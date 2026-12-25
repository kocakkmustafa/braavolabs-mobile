const { withXcodeProject, withEntitlementsPlist } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");
const ownBuildFiles = require("./ownBuildFiles.cjs");
const groupId = config => "group." + config.ios.bundleIdentifier + ".share";
const name = "BraavoShare";

function configure(project, config, ios) {
  addTarget(project, config, ios);
  ownBuildFiles(project);
}

function addTarget(project, config, ios) {
  const objects = project.hash.project.objects;
  const dir = path.join(ios, name);
  fs.mkdirSync(dir, { recursive: true });
  const files = ["SharePreview.swift", "ShareViewController.swift", "DraftBox.swift", "ShareBridge.swift", "ShareBridge.m", name + "-Info.plist"];
  for (const file of files) {
    fs.copyFileSync(path.join(__dirname, "../native/share", file), path.join(dir, file));
  }
  const box = path.join(dir, "DraftBox.swift");
  fs.writeFileSync(box, fs.readFileSync(box, "utf8").replace("__SHARE_GROUP__", groupId(config)));
  fs.writeFileSync(path.join(dir, name + ".entitlements"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>com.apple.security.application-groups</key>
<array><string>${groupId(config)}</string></array></dict></plist>`);
  const strings = {};
  const labels = require("../native/share/labels.json");
  for (const key of Object.keys(labels.en)) {
    const localizations = {};
    for (const [locale, values] of Object.entries(labels)) {
      localizations[locale] = { stringUnit: { state: "translated", value: values[key] } };
    }
    strings[key] = { extractionState: "manual", localizations };
  }
  fs.writeFileSync(path.join(dir, "Localizable.xcstrings"), JSON.stringify({ sourceLanguage: "en", strings, version: "1.0" }));
  if (Object.values(objects.PBXNativeTarget).some(t => t.name?.replaceAll('"', "") === name)) return;
  const host = project.getFirstTarget().uuid;
  const group = project.getFirstProject().firstProject.mainGroup;
  for (const file of ["DraftBox.swift", "ShareBridge.swift", "ShareBridge.m"]) {
    if (!project.addSourceFile(name + "/" + file, { target: host }, group)) throw new Error("Duplicate Share source");
  }
  // The Expo template has no target dependencies. xcode only links existing sections.
  objects.PBXContainerItemProxy ??= {};
  objects.PBXTargetDependency ??= {};
  const target = project.addTarget(name, "app_extension", name, config.ios.bundleIdentifier + ".share");
  project.addBuildPhase(files.slice(0, 3).map(file => name + "/" + file), "PBXSourcesBuildPhase", "Sources", target.uuid);
  const resource = name + "/Localizable.xcstrings";
  project.addBuildPhase([resource], "PBXResourcesBuildPhase", "Resources", target.uuid);
  for (const ref of Object.values(objects.PBXFileReference)) {
    if (ref.path?.includes(resource)) ref.lastKnownFileType = "text.json.xcstrings";
  }
  const list = objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
  for (const { value } of list.buildConfigurations) {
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

module.exports = (config, options) => {
  if (options?.enabled !== true) return config;
  config = withEntitlementsPlist(config, mod => {
    const key = "com.apple.security.application-groups";
    mod.modResults[key] = Array.from(new Set([...(mod.modResults[key] ?? []), groupId(mod)]));
    return mod;
  });
  return withXcodeProject(config, mod => {
    configure(mod.modResults, mod, mod.modRequest.platformProjectRoot);
    return mod;
  });
};
module.exports.configure = configure;
