import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const entry = "./plugins/withPhoneKey.cjs";
const plugin = require("../plugins/withPhoneKey.cjs");
it("leaves both targets unchanged unless explicitly enabled", () => {
  expect(require("../app.json").expo.plugins).toContainEqual([entry, { enabled: false }]);
  const config = Object.freeze({});
  expect(plugin(config)).toBe(config);
  expect(plugin(config, { enabled: false })).toBe(config);
});

it("registers exactly once on both Expo templates", () => {
  const dir = mkdtempSync(join(tmpdir(), "phone-key-"));
  const template = (path: string) => execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", "package/" + path]);
  try {
    const app = template("android/app/src/main/java/com/helloworld/MainApplication.kt").toString();
    const registered = plugin.android(plugin.android(app, dir), dir);
    expect(registered.match(/PhoneKeyPackage\(\)/g)).toHaveLength(1);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/PhoneKeyPackage.java"))).toBe(true);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/ArtifactInput.java"))).toBe(true);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/StopInput.java"))).toBe(true);
    expect(() => plugin.android("unknown", dir)).toThrow();
    const file = join(dir, "project.pbxproj");
    writeFileSync(file, template("ios/HelloWorld.xcodeproj/project.pbxproj"));
    const project = require("xcode").project(file).parseSync();
    plugin.ios(project, dir);
    plugin.ios(project, dir);
    const sources = project.writeSync().split("/* Begin PBXSourcesBuildPhase section */")[1].split("/* End PBXSourcesBuildPhase section */")[0];
    expect(sources.match(/PhoneKey.swift in Sources/g)).toHaveLength(1);
    expect(sources.match(/PhoneKey.m in Sources/g)).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
