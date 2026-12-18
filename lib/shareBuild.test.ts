import { SUPPORTED_LOCALES } from "./localeRegistry";
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;
const entry = "./plugins/withSharePreview.cjs";

describe("MOB-13 native target", () => {
  it("ships disabled and never changes the host config while off", () => {
    expect(app.plugins).toContainEqual([entry, { enabled: false }]);
    const plugin = require("../plugins/withSharePreview.cjs");
    const config = Object.freeze({});
    expect(plugin(config, { enabled: false })).toBe(config);
    expect(plugin(config)).toBe(config);
  });

  it("embeds the share extension once alongside the lock widget", () => {
    const { configure } = require("../plugins/withSharePreview.cjs");
    const xcode = require("xcode");
    const dir = mkdtempSync(join(tmpdir(), "share-"));
    try {
      const file = join(dir, "project.pbxproj");
      writeFileSync(file, execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", "package/ios/HelloWorld.xcodeproj/project.pbxproj"]));
      const project = xcode.project(file).parseSync();
      require("../plugins/withLockStatus.cjs").configure(project, app, dir);
      configure(project, app, dir);
      configure(project, app, dir);
      writeFileSync(file, project.writeSync());
      const parsed = xcode.project(file).parseSync();
      const objects = parsed.hash.project.objects;
      const targets = Object.values<any>(objects.PBXNativeTarget).filter(t => t.isa);
      expect(targets).toHaveLength(3);
      const [host, widget, share] = targets;
      const files = (target: any, phase: string) => target.buildPhases.flatMap(({ value }: any) =>
        (objects[phase]?.[value]?.files ?? []).map((f: any) => objects.PBXBuildFile[f.value].fileRef));
      const paths = (target: any) => files(target, "PBXSourcesBuildPhase").map((id: string) =>
        objects.PBXFileReference[id].path.replaceAll('"', "").split("/").pop());
      expect(paths(host)).toEqual(expect.arrayContaining(["LockStatus.swift", "LockBridge.swift", "LockBridge.m"]));
      expect(paths(host)).not.toContain("LockWidget.swift");
      expect(paths(widget).sort()).toEqual(["LockStatus.swift", "LockWidget.swift"]);
      expect(files(host, "PBXCopyFilesBuildPhase")).toEqual([widget.productReference, share.productReference]);
      expect(host.dependencies).toHaveLength(2);
      expect(paths(share).sort()).toEqual(["DraftBox.swift", "SharePreview.swift", "ShareViewController.swift"]);
      expect(paths(host)).toEqual(expect.arrayContaining(["DraftBox.swift", "ShareBridge.swift", "ShareBridge.m"]));
      expect(readFileSync(join(dir, "BraavoShare/BraavoShare.entitlements"), "utf8")).toContain("group." + app.ios.bundleIdentifier + ".share");
      expect(paths(host)).not.toContain("SharePreview.swift");
      const plist = readFileSync(join(dir, "BraavoShare/BraavoShare-Info.plist"), "utf8");
      expect(plist).toContain("com.apple.share-services");
      expect(plist).toContain("NSExtensionActivationSupportsText");
      expect(plist).not.toContain("TRUEPREDICATE");
      const catalog = JSON.parse(readFileSync(join(dir, "BraavoShare/Localizable.xcstrings"), "utf8"));
      for (const key of ["Preview", "Cancel", "Done", "Notice", "Invalid", "Transfer", "Unavailable"]) {
        for (const locale of SUPPORTED_LOCALES) expect(catalog.strings[key].localizations[locale].stringUnit.value).toBeTruthy();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
