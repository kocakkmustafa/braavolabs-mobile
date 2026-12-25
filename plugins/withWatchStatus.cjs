const { withXcodeProject } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");
const ownBuildFiles = require("./ownBuildFiles.cjs");
const name = "BraavoWatch";

function configure(project, config, ios) {
  addTarget(project, config, ios);
  ownBuildFiles(project);
}

function addTarget(project, config, ios) {
  const objects = project.hash.project.objects;
  const dir = path.join(ios, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ["WatchCounts.swift", "WatchStatusApp.swift", "WatchDecision.swift", "WatchLink.swift", "WatchBridge.swift", "WatchBridge.m"]) {
    fs.copyFileSync(path.join(__dirname, "../native/watch-status", file), path.join(dir, file));
  }
  const labels = require("../native/watch-status/labels.json");
  const strings = {};
  for (const [index, key] of ["active", "pending", "unavailable", "review", "phoneOnly",
    "approve", "reject", "approveOnPhone", "sending", "approved", "rejected", "unknown", "notSent"].entries()) {
    const localizations = {};
    for (const [locale, values] of Object.entries(labels)) {
      localizations[locale] = { stringUnit: { state: "translated", value: values[index] } };
    }
    strings[key] = { extractionState: "manual", localizations };
  }
  fs.writeFileSync(path.join(dir, "Localizable.xcstrings"), JSON.stringify({ sourceLanguage: "en", strings, version: "1.0" }));
  const plist = fs.readFileSync(path.join(__dirname, "../native/watch-status/Info.plist"), "utf8");
  fs.writeFileSync(path.join(dir, name + "-Info.plist"), plist.replace("__COMPANION__", config.ios.bundleIdentifier));
  if (Object.values(objects.PBXNativeTarget).some(t => t.name?.replaceAll('"', "") === name)) return;
  const host = project.getFirstTarget().uuid;
  const group = project.getFirstProject().firstProject.mainGroup;
  for (const file of ["WatchCounts.swift", "WatchBridge.swift", "WatchBridge.m"]) {
    if (!project.addSourceFile(name + "/" + file, { target: host }, group)) throw new Error("Duplicate Watch source");
  }
  objects.PBXContainerItemProxy ??= {};
  objects.PBXTargetDependency ??= {};
  // Use xcode's Watch embedding phase but compile a single-target SwiftUI app.
  const target = project.addTarget(name, "watch2_app", name, config.ios.bundleIdentifier + ".watchkitapp");
  target.pbxNativeTarget.productType = '"com.apple.product-type.application"';
  // MOB-12: the Watch-only decision signer and its desk compile into the Watch target only, never the phone host.
  project.addBuildPhase([name + "/WatchCounts.swift", name + "/WatchStatusApp.swift", name + "/WatchDecision.swift", name + "/WatchLink.swift"], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([name + "/Localizable.xcstrings"], "PBXResourcesBuildPhase", "Resources", target.uuid);
  for (const ref of Object.values(objects.PBXFileReference)) {
    if (ref.path?.includes(name + "/Localizable.xcstrings")) ref.lastKnownFileType = "text.json.xcstrings";
  }
  const list = objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
  for (const { value } of list.buildConfigurations) {
    Object.assign(objects.XCBuildConfiguration[value].buildSettings, {
      SDKROOT: "watchos",
      SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
      WATCHOS_DEPLOYMENT_TARGET: "10.0",
      SWIFT_VERSION: "5.0",
      TARGETED_DEVICE_FAMILY: "4",
      MARKETING_VERSION: config.version,
      CURRENT_PROJECT_VERSION: config.ios.buildNumber || "1",
    });
  }
}
module.exports = (config, options) => options?.enabled !== true ? config : withXcodeProject(config, mod => {
  configure(mod.modResults, mod, mod.modRequest.platformProjectRoot);
  return mod;
});
module.exports.configure = configure;
