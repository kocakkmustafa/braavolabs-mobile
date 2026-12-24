/* global __dirname */
const { withInfoPlist, withXcodeProject, withMainApplication, AndroidConfig } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

function copy(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of files) fs.copyFileSync(path.join(__dirname, "../native/phone-key", file), path.join(dir, file));
}

function ios(project, root) {
  const files = ["PhoneKey.swift", "PhoneKey.m", "InstallationInput.swift", "InstallationKey.swift"];
  copy(path.join(root, "PhoneKey"), files);
  for (const file of files) {
    const source = "PhoneKey/" + file;
    if (!project.hasFile(source) && !project.addSourceFile(source, { target: project.getFirstTarget().uuid },
      project.getFirstProject().firstProject.mainGroup)) throw new Error("Cannot add phone key bridge");
  }
}

function android(contents, root) {
  const anchor = "PackageList(this).packages.apply {";
  const registration = "add(com.braavolabs.phonekey.PhoneKeyPackage())";
  if (contents.split(anchor).length !== 2) throw new Error("Unknown Android package list");
  copy(path.join(root, "app/src/main/java/com/braavolabs/phonekey"), ["PhoneKeyPackage.java", "Es256.java", "ArtifactInput.java", "OrderedInput.java", "StopInput.java",
    "RelayInput.java", "InstallationInput.java", "InstallationKey.java"]);
  return contents.includes(registration) ? contents : contents.replace(anchor, anchor + "\n          " + registration);
}

module.exports = (config, options) => {
  if (options?.enabled !== true) return config;
  config = AndroidConfig.Permissions.withPermissions(config, ["android.permission.USE_BIOMETRIC"]);
  config = withInfoPlist(config, mod => {
    mod.modResults.NSFaceIDUsageDescription = "Use Face ID to verify approvals, Stop requests and phone pairing signatures.";
    return mod;
  });
  config = withXcodeProject(config, mod => {
    ios(mod.modResults, mod.modRequest.platformProjectRoot);
    return mod;
  });
  return withMainApplication(config, mod => {
    mod.modResults.contents = android(mod.modResults.contents, mod.modRequest.platformProjectRoot);
    return mod;
  });
};
module.exports.ios = ios;
module.exports.android = android;
