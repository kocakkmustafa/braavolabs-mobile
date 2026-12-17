const { withXcodeProject } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");
const labels = require("../native/shortcuts/labels.json");

function configure(project, ios) {
  const name = "BraavoShortcuts";
  const dir = path.join(ios, name);
  fs.mkdirSync(dir, { recursive: true });
  const target = project.getFirstTarget().uuid;
  const group = project.getFirstProject().firstProject.mainGroup;
  const refs = project.hash.project.objects.PBXFileReference;
  const exists = file => Object.values(refs).find(r => r.path?.replaceAll('"', "") === name + "/" + file);
  for (const file of ["PendingCount.swift", "ApprovalShortcut.swift", "ShortcutBridge.m"]) {
    fs.copyFileSync(path.join(__dirname, "../native/shortcuts", file), path.join(dir, file));
    if (!exists(file)) project.addSourceFile(name + "/" + file, { target }, group);
  }
  for (const table of [name, "AppShortcuts"]) {
    const strings = {};
    for (const key of table === name ? ["title", "ask", "unavailable"] : ["phrase"]) {
      const localizations = {};
      for (const [locale, row] of Object.entries(labels)) {
        localizations[locale] = { stringUnit: { state: "translated", value: row[key] } };
      }
      strings[labels.en[key]] = { extractionState: "manual", localizations };
    }
    const file = table + ".xcstrings";
    fs.writeFileSync(path.join(dir, file), JSON.stringify({ sourceLanguage: "en", strings, version: "1.0" }));
    if (!exists(file)) project.addResourceFile(name + "/" + file, { target }, group);
    exists(file).lastKnownFileType = "text.json.xcstrings";
  }
}

module.exports = (config, options) => options?.enabled === true
  ? withXcodeProject(config, mod => {
      configure(mod.modResults, mod.modRequest.platformProjectRoot);
      return mod;
    })
  : config;
module.exports.configure = configure;
