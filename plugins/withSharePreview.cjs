const { withXcodeProject } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");
const name = "BraavoShare";

function configure(project, config, ios) {
  const objects = project.hash.project.objects;
  const dir = path.join(ios, name);
  fs.mkdirSync(dir, { recursive: true });
  const files = ["SharePreview.swift", "ShareViewController.swift", name + "-Info.plist"];
  for (const file of files) {
    fs.copyFileSync(path.join(__dirname, "../native/share", file), path.join(dir, file));
  }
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
  // The Expo template has no target dependencies. xcode only links existing sections.
  objects.PBXContainerItemProxy ??= {};
  objects.PBXTargetDependency ??= {};
  const target = project.addTarget(name, "app_extension", name, config.ios.bundleIdentifier + ".share");
  project.addBuildPhase(files.slice(0, 2).map(file => name + "/" + file), "PBXSourcesBuildPhase", "Sources", target.uuid);
  const resource = name + "/Localizable.xcstrings";
  project.addBuildPhase([resource], "PBXResourcesBuildPhase", "Resources", target.uuid);
  for (const ref of Object.values(objects.PBXFileReference)) {
    if (ref.path?.includes(resource)) ref.lastKnownFileType = "text.json.xcstrings";
  }
  const list = objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
  for (const { value } of list.buildConfigurations) {
    Object.assign(objects.XCBuildConfiguration[value].buildSettings, {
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
  return withXcodeProject(config, mod => {
    configure(mod.modResults, mod, mod.modRequest.platformProjectRoot);
    return mod;
  });
};
module.exports.configure = configure;
