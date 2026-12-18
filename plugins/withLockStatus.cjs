const { withInfoPlist, withXcodeProject } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");
const name = "BraavoStatus";

function configure(project, config, ios) {
  const objects = project.hash.project.objects;
  const dir = path.join(ios, name);
  fs.mkdirSync(dir, { recursive: true });
  const files = ["LockStatus.swift", "LockWidget.swift", "LockBridge.swift", "LockBridge.m", name + "-Info.plist"];
  for (const file of files) {
    fs.copyFileSync(path.join(__dirname, "../native/lock-status", file), path.join(dir, file));
  }
  const existing = Object.values(objects.PBXNativeTarget).find(t => t.name?.replaceAll('"', "") === name);
  if (existing) return syncVersions(objects, existing, config);
  const host = project.getFirstTarget().uuid;
  const group = project.getFirstProject().firstProject.mainGroup;
  for (const file of ["LockStatus.swift", "LockBridge.swift", "LockBridge.m"]) {
    if (!project.addSourceFile(name + "/" + file, { target: host }, group)) throw new Error("Duplicate lock status source");
  }
  // The Expo template has no target dependencies. xcode only links existing sections.
  objects.PBXContainerItemProxy ??= {};
  objects.PBXTargetDependency ??= {};
  const target = project.addTarget(name, "app_extension", name, config.ios.bundleIdentifier + ".status");
  project.addBuildPhase([name + "/LockStatus.swift", name + "/LockWidget.swift"], "PBXSourcesBuildPhase", "Sources", target.uuid);
  syncVersions(objects, target.pbxNativeTarget, config);
}

function syncVersions(objects, target, config) {
  const list = objects.XCConfigurationList[target.buildConfigurationList];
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
  config = withInfoPlist(config, mod => {
    mod.modResults.NSSupportsLiveActivities = true;
    return mod;
  });
  return withXcodeProject(config, mod => {
    configure(mod.modResults, mod, mod.modRequest.platformProjectRoot);
    return mod;
  });
};
module.exports.configure = configure;
