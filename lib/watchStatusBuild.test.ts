import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "./localeRegistry";
import * as flags from "./lockStatus";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;

it("MOB-12 has independent disabled gates", () => {
  expect(flags.WATCH_STATUS).toBe(false);
  expect(app.plugins).toContainEqual(["./plugins/withWatchStatus.cjs", { enabled: false }]);
  const plugin = require("../plugins/withWatchStatus.cjs");
  const config = Object.freeze({});
  expect(plugin(config)).toBe(config);
  expect(plugin(config, { enabled: false })).toBe(config);
});

it.each([false, true])(
  "embeds exactly one read-only Watch companion with Live Activity %s",
  (lock) => {
    const { configure } = require("../plugins/withWatchStatus.cjs");
    const xcode = require("xcode");
    const dir = mkdtempSync(join(tmpdir(), "watch-status-"));
    try {
      const file = join(dir, "project.pbxproj");
      writeFileSync(
        file,
        execFileSync("tar", [
          "xOf",
          "node_modules/expo/template.tgz",
          "package/ios/HelloWorld.xcodeproj/project.pbxproj",
        ]),
      );
      const project = xcode.project(file).parseSync();
      if (lock) require("../plugins/withLockStatus.cjs").configure(project, app, dir);
      configure(project, app, dir);
      configure(project, app, dir);
      writeFileSync(file, project.writeSync());
      const objects = xcode.project(file).parseSync().hash.project.objects;
      const targets = Object.values<any>(objects.PBXNativeTarget).filter((t) => t.isa);
      expect(targets).toHaveLength(lock ? 3 : 2);
      const host = targets[0],
        watch = targets.find((t) => t.name.includes("BraavoWatch"));
      const files = (target: any, phase: string) =>
        target.buildPhases.flatMap(({ value }: any) =>
          (objects[phase]?.[value]?.files ?? []).map(
            (f: any) => objects.PBXBuildFile[f.value].fileRef,
          ),
        );
      const paths = (target: any) =>
        files(target, "PBXSourcesBuildPhase").map((id: string) =>
          objects.PBXFileReference[id].path.replaceAll('"', "").split("/").pop(),
        );
      expect(paths(host)).toEqual(
        expect.arrayContaining(["WatchCounts.swift", "WatchBridge.swift", "WatchBridge.m"]),
      );
      expect(paths(host)).not.toContain("WatchStatusApp.swift");
      expect(paths(host)).not.toContain("WatchDecision.swift");
      expect(paths(watch).sort()).toEqual([
        "WatchCounts.swift",
        "WatchDecision.swift",
        "WatchStatusApp.swift",
      ]);
      expect(files(host, "PBXCopyFilesBuildPhase").sort()).toEqual(
        targets
          .slice(1)
          .map((t) => t.productReference)
          .sort(),
      );
      expect(host.dependencies).toHaveLength(targets.length - 1);
      expect(readFileSync(join(dir, "BraavoWatch/BraavoWatch-Info.plist"), "utf8")).toContain(
        app.ios.bundleIdentifier,
      );
      const strings = JSON.parse(
        readFileSync(join(dir, "BraavoWatch/Localizable.xcstrings"), "utf8"),
      );
      for (const key of ["active", "pending", "unavailable", "review", "phoneOnly"]) {
        for (const locale of SUPPORTED_LOCALES)
          expect(strings.strings[key].localizations[locale].stringUnit.value).toBeTruthy();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
