import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;
const entry = "./plugins/withLockStatus.cjs";

describe("MOB-11 native target", () => {
  it("ships disabled and never changes the host config while off", () => {
    expect(app.plugins).toContainEqual([entry, { enabled: false }]);
    const plugin = require("../plugins/withLockStatus.cjs");
    const config = Object.freeze({});
    expect(plugin(config, { enabled: false })).toBe(config);
    expect(plugin(config)).toBe(config);
  });

  it("hands a background push to the bridge, once, and refuses an AppDelegate it does not know", () => {
    const { receivePush } = require("../plugins/withLockStatus.cjs");
    const template = execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", "package/ios/HelloWorld/AppDelegate.swift"], { encoding: "utf8" });
    const once = receivePush(template);
    expect(once.split("LockBridge.pushArrived(completionHandler)")).toHaveLength(2);
    expect(receivePush(once)).toBe(once);
    expect(() => receivePush(template.replace("ExpoReactNativeFactoryProvider", "Other"))).toThrow("AppDelegate");
  });

  it("embeds one extension and keeps widget and host sources separate", () => {
    const { configure } = require("../plugins/withLockStatus.cjs");
    const xcode = require("xcode");
    const dir = mkdtempSync(join(tmpdir(), "lock-status-"));
    try {
      const file = join(dir, "project.pbxproj");
      writeFileSync(file, execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", "package/ios/HelloWorld.xcodeproj/project.pbxproj"]));
      const project = xcode.project(file).parseSync();
      configure(project, app, dir);
      configure(project, { ...app, version: "2.1.0", ios: { ...app.ios, buildNumber: "42" } }, dir);
      writeFileSync(file, project.writeSync());
      const parsed = xcode.project(file).parseSync();
      const objects = parsed.hash.project.objects;
      const targets = Object.values<any>(objects.PBXNativeTarget).filter(t => t.isa);
      expect(targets).toHaveLength(2);
      const [host, widget] = targets;
      for (const { value } of objects.XCConfigurationList[widget.buildConfigurationList].buildConfigurations) {
        expect(objects.XCBuildConfiguration[value].buildSettings).toMatchObject({
          MARKETING_VERSION: "2.1.0", CURRENT_PROJECT_VERSION: 42,
        });
      }
      const files = (target: any, phase: string) => target.buildPhases.flatMap(({ value }: any) =>
        (objects[phase]?.[value]?.files ?? []).map((f: any) => objects.PBXBuildFile[f.value].fileRef));
      const paths = (target: any) => files(target, "PBXSourcesBuildPhase").map((id: string) =>
        objects.PBXFileReference[id].path.replaceAll('"', "").split("/").pop());
      expect(paths(host)).toEqual(expect.arrayContaining(["LockStatus.swift", "LockBridge.swift", "LockBridge.m"]));
      expect(paths(host)).not.toContain("LockWidget.swift");
      expect(paths(widget).sort()).toEqual(["LockStatus.swift", "LockWidget.swift"]);
      expect(files(host, "PBXCopyFilesBuildPhase")).toEqual([widget.productReference]);
      expect(host.dependencies).toHaveLength(1);
      expect(readFileSync(join(dir, "BraavoStatus/BraavoStatus-Info.plist"), "utf8")).toContain("com.apple.widgetkit-extension");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
