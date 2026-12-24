import { expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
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
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/OrderedInput.java"))).toBe(true);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/StopInput.java"))).toBe(true);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/RelayInput.java"))).toBe(true);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/InstallationInput.java"))).toBe(true);
    expect(existsSync(join(dir, "app/src/main/java/com/braavolabs/phonekey/InstallationKey.java"))).toBe(true);
    expect(() => plugin.android("unknown", dir)).toThrow();
    const file = join(dir, "project.pbxproj");
    writeFileSync(file, template("ios/HelloWorld.xcodeproj/project.pbxproj"));
    const project = require("xcode").project(file).parseSync();
    plugin.ios(project, dir);
    plugin.ios(project, dir);
    const sources = project.writeSync().split("/* Begin PBXSourcesBuildPhase section */")[1].split("/* End PBXSourcesBuildPhase section */")[0];
    expect(sources.match(/PhoneKey.swift in Sources/g)).toHaveLength(1);
    expect(sources.match(/PhoneKey.m in Sources/g)).toHaveLength(1);
    expect(sources.match(/InstallationInput.swift in Sources/g)).toHaveLength(1);
    expect(sources.match(/InstallationKey.swift in Sources/g)).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// CI must have a JDK (the runner image does); only a developer machine without one may skip.
const jdk = spawnSync("javac", ["-version"]).status === 0;
it.skipIf(!jdk && !process.env.CI)("passes the native Java tests, the Android focus wait included", () => {
  const out = mkdtempSync(join(tmpdir(), "phone-key-java-"));
  const native = join(__dirname, "../native/phone-key");
  try {
    const sources = readdirSync(native, { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".java"));
    execFileSync("javac", ["-d", out, ...sources.map(f => join(native, f))], { stdio: "pipe" });
    const tests = sources.filter(f => /^tests.[A-Za-z0-9]+Test\.java$/.test(f)).map(f => f.slice(6, -5));
    expect(tests.sort()).toEqual(["ArtifactInputTest", "Es256Test", "InstallationInputTest", "InstallationKeyTest", "OrderedInputTest", "RelayInputTest", "StopFocusTest", "StopInputTest"]);
    // A failed check exits non-zero, which throws here.
    for (const name of tests) execFileSync("java", ["-ea", "-cp", out, "com.braavolabs.phonekey." + name], { stdio: "pipe" });
  } finally { rmSync(out, { recursive: true, force: true }); }
}, 120_000);

const swift = process.platform === "darwin" && spawnSync("xcrun", ["swiftc", "--version"]).status === 0;
it.skipIf(!swift)("passes the same installation checks in Swift", () => {
  const out = mkdtempSync(join(tmpdir(), "phone-key-swift-"));
  const native = join(__dirname, "../native/phone-key");
  try {
    execFileSync("xcrun", ["swiftc", "-parse-as-library", join(native, "InstallationInput.swift"),
      join(native, "tests/installation-input.swift"), "-o", join(out, "check")], { stdio: "pipe" });
    execFileSync(join(out, "check"), { stdio: "pipe" });
  } finally { rmSync(out, { recursive: true, force: true }); }
}, 120_000);
