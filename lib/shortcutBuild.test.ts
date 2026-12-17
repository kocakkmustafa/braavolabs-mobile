import { expect, it } from "vitest";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "./localeRegistry";
import * as flags from "./lockStatus";

const require = createRequire(import.meta.url);
const entry = "./plugins/withApprovalShortcut.cjs";

it("MOB-13 defaults off in JS and native generation", () => {
  expect(flags.SHORTCUT_STATUS).toBe(false);
  expect(require("../app.json").expo.plugins).toContainEqual([entry, { enabled: false }]);
  const plugin = require("../plugins/withApprovalShortcut.cjs");
  const config = Object.freeze({});
  expect(plugin(config)).toBe(config);
  expect(plugin(config, { enabled: false })).toBe(config);
});

it("installs the read-only shortcut and localized dialogs once on the app only", () => {
  const dir = mkdtempSync(join(tmpdir(), "shortcut-"));
  try {
    const file = join(dir, "project.pbxproj");
    writeFileSync(file, execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", "package/ios/HelloWorld.xcodeproj/project.pbxproj"]));
    const xcode = require("xcode");
    const project = xcode.project(file).parseSync();
    const { configure } = require("../plugins/withApprovalShortcut.cjs");
    configure(project, dir);
    configure(project, dir);
    writeFileSync(file, project.writeSync());
    const objects = xcode.project(file).parseSync().hash.project.objects;
    const names = Object.values<any>(objects.PBXBuildFile).filter(row => row.isa)
      .map(row => objects.PBXFileReference[row.fileRef]?.path?.replaceAll('"', "").split("/").pop());
    for (const name of ["PendingCount.swift", "ApprovalShortcut.swift", "ShortcutBridge.m", "BraavoShortcuts.xcstrings", "AppShortcuts.xcstrings"]) {
      expect(names.filter(n => n === name)).toHaveLength(1);
    }
    for (const table of ["BraavoShortcuts", "AppShortcuts"]) {
      const catalog = JSON.parse(readFileSync(join(dir, "BraavoShortcuts", table + ".xcstrings"), "utf8"));
      expect(Object.keys(catalog.strings).length).toBeGreaterThan(0);
      for (const [key, row] of Object.entries<any>(catalog.strings)) {
        for (const locale of SUPPORTED_LOCALES) {
          const text = row.localizations[locale].stringUnit.value;
          expect(text).toBeTruthy();
          for (const token of ["${applicationName}", "%lld"]) expect(text.split(token).length).toBe(key.split(token).length);
        }
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
