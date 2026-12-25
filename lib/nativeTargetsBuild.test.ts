import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;
const xcode = require("xcode");
const PLUGINS = ["withLockStatus", "withHomeWidget", "withWatchStatus", "withSharePreview"];

/** The project after the plugins ran over a fresh one, `times` times, written and read each time as prebuild does. */
function prebuild(names: string[], times: number, check: (objects: any, file: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "native-targets-"));
  try {
    const file = join(dir, "project.pbxproj");
    writeFileSync(file, execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", "package/ios/HelloWorld.xcodeproj/project.pbxproj"]));
    for (let i = 0; i < times; i++) {
      const project = xcode.project(file).parseSync();
      for (const name of names) require(`../plugins/${name}.cjs`).configure(project, app, dir);
      writeFileSync(file, project.writeSync());
    }
    check(xcode.project(file).parseSync().hash.project.objects, file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Every use of a build file in a phase. CocoaPods wants each one in exactly one phase. */
const uses = (objects: any): string[] => Object.entries<any>(objects).filter(([kind]) => kind.endsWith("BuildPhase"))
  .flatMap(([, phases]) => Object.values<any>(phases)).flatMap(phase => (phase?.files ?? []).map((f: any) => f.value));
const count = (objects: any, kind: string) => Object.values<any>(objects[kind]).filter(o => o.isa).length;

const ruby = spawnSync("ruby", ["-e", 'require "xcodeproj"']).status === 0;

describe("MOB-11 the app's extensions in one project", () => {
  it.each([
    ["the lock screen alone", ["withLockStatus"], 2],
    ["the lock screen and the home widget", ["withLockStatus", "withHomeWidget"], 3],
    ["the home widget first", ["withHomeWidget", "withLockStatus"], 3],
    ["every extension", PLUGINS, 5],
  ])("%s: one build file for one phase, also after a second prebuild", (_name, names, targets) => {
    let first = 0;
    for (const times of [1, 2]) {
      prebuild(names, times, objects => {
        const all = uses(objects);
        expect(new Set(all).size).toBe(all.length);
        for (const id of all) expect(objects.PBXBuildFile[id]?.isa).toBe("PBXBuildFile");
        expect(count(objects, "PBXNativeTarget")).toBe(targets);
        first ||= all.length;
        expect(all).toHaveLength(first);
      });
    }
  });

  it("repairs a folder that an earlier version wrote with a shared build file", () => {
    const own = require("../plugins/ownBuildFiles.cjs");
    let next = 0;
    const file = { isa: "PBXBuildFile", fileRef: "ref" };
    const phase = () => ({ files: [{ value: "one", comment: "A.swift in Sources" }] });
    const objects: any = { PBXBuildFile: { one: file, one_comment: "A.swift in Sources" }, PBXSourcesBuildPhase: { a: phase(), a_comment: "Sources", b: phase(), b_comment: "Sources" } };
    const project = { hash: { project: { objects } }, generateUuid: () => `new${next++}` };
    own(project);
    own(project);
    expect(uses(objects)).toEqual(["one", "new0"]);
    expect(objects.PBXBuildFile).toEqual({ one: file, one_comment: "A.swift in Sources", new0: file, new0_comment: "A.swift in Sources" });
  });

  // The library of `pod install` itself, where it is installed.
  it.runIf(ruby)("CocoaPods can open and save the project with every extension", () => {
    prebuild(PLUGINS, 2, (_objects, file) => {
      const saved = spawnSync("ruby", ["-e", 'require "xcodeproj"; p = Xcodeproj::Project.open(ARGV[0]); p.save; puts p.targets.size', join(file, "..")], { encoding: "utf8" });
      expect(saved.stderr).toBe("");
      expect(saved.stdout.trim()).toBe("5");
    });
  });
});
