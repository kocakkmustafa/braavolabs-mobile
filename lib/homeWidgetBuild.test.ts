import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "./localeRegistry";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;
const plugin = require("../plugins/withHomeWidget.cjs");
const lock = require("../plugins/withLockStatus.cjs");
const labels = require("../native/home-widget/labels.json");
const template = (file: string) => execFileSync("tar", ["xOf", "node_modules/expo/template.tgz", `package/ios/${file}`], { encoding: "utf8" });

const swift = process.platform === "darwin" && spawnSync("xcrun", ["swiftc", "--version"]).status === 0;
const WORDS = ["Waiting", "About", "AsOf %@", "Never", "Off", "SignedOut", "NoCompany", "Refused", "Old", "Offline", "NoConnection"];

describe("MOB-11 home screen widget, native target", () => {
  it("ships disabled and never changes the host config while off", () => {
    expect(app.plugins).toContainEqual(["./plugins/withHomeWidget.cjs", { enabled: false }]);
    const config = Object.freeze({});
    expect(plugin(config, { enabled: false })).toBe(config);
    expect(plugin(config)).toBe(config);
  });

  it("gets the push alone or together with the lock screen, once", () => {
    const plain = template("HelloWorld/AppDelegate.swift");
    const mine = "WidgetBridge.pushArrived(completionHandler)";
    const alone = plugin.receivePush(plain);
    const both = plugin.receivePush(lock.receivePush(plain));
    expect(alone.split(mine)).toHaveLength(2);
    expect(both.split(`LockBridge.pushArrived(${mine})`)).toHaveLength(2);
    for (const text of [alone, both]) {
      expect(text.split("didReceiveRemoteNotification userInfo")).toHaveLength(2);
      expect(plugin.receivePush(text)).toBe(text);
    }
    // A second prebuild over the same folder runs the lock screen's part again too.
    expect(lock.receivePush(both)).toBe(both);
    // The lock screen turned on later, over a folder that has only the widget.
    const later = lock.receivePush(alone);
    expect(later.split(`LockBridge.pushArrived(${mine})`)).toHaveLength(2);
    expect(later.split("didReceiveRemoteNotification userInfo")).toHaveLength(2);
    expect(plugin.receivePush(lock.receivePush(later))).toBe(later);
    expect(() => plugin.receivePush(plain.replace("ExpoReactNativeFactoryProvider", "Other"))).toThrow("AppDelegate");
  });

  it("both receivers get the push when both are in the build, in the order of app.json", async () => {
    let config: any = { name: "x", slug: "x", ios: { bundleIdentifier: "a.b" } };
    const names: string[] = app.plugins.map((entry: unknown) => Array.isArray(entry) ? entry[0] : entry);
    const both = names.filter(name => /with(HomeWidget|LockStatus)\.cjs$/.test(name));
    expect(both).toHaveLength(2);
    for (const name of both) config = require(join("..", name))(config, { enabled: true });
    const result = await config.mods.ios.appDelegate({
      ...config, modRequest: { platform: "ios", modName: "appDelegate", nextMod: async (c: unknown) => c },
      modResults: { language: "swift", contents: template("HelloWorld/AppDelegate.swift") },
    });
    expect(result.modResults.contents).toContain("LockBridge.pushArrived(WidgetBridge.pushArrived(completionHandler))");
  });

  it("declares the shared defaults to Apple only when it is in the build", () => {
    const reasons = (config: any) => config.ios.privacyManifests.NSPrivacyAccessedAPITypes
      .filter((t: any) => t.NSPrivacyAccessedAPIType === "NSPrivacyAccessedAPICategoryUserDefaults").map((t: any) => t.NSPrivacyAccessedAPITypeReasons);
    const others = (config: any) => config.ios.privacyManifests.NSPrivacyAccessedAPITypes.length;
    expect(reasons(app)).toEqual([["CA92.1"]]);
    const on = plugin(structuredClone(app), { enabled: true });
    expect(reasons(on)).toEqual([["CA92.1", "1C8F.1"]]);
    expect(others(on)).toBe(others(app));
    expect(reasons(plugin({ name: "x", slug: "x", ios: { bundleIdentifier: "a.b" } }, { enabled: true }))).toEqual([["1C8F.1"]]);
  });

  it("stands beside the lock screen's extension, with its own sources, group and all languages", () => {
    const xcode = require("xcode");
    const dir = mkdtempSync(join(tmpdir(), "home-widget-"));
    try {
      const file = join(dir, "project.pbxproj");
      writeFileSync(file, template("HelloWorld.xcodeproj/project.pbxproj"));
      const project = xcode.project(file).parseSync();
      lock.configure(project, app, dir);
      plugin.configure(project, app, dir);
      plugin.configure(project, { ...app, version: "2.1.0", ios: { ...app.ios, buildNumber: "42" } }, dir);
      writeFileSync(file, project.writeSync());
      const objects = xcode.project(file).parseSync().hash.project.objects;
      const targets = Object.values<any>(objects.PBXNativeTarget).filter(t => t.isa);
      expect(targets).toHaveLength(3);
      const host = targets[0];
      const widget = targets.find(t => t.name.includes("BraavoWidget"));
      for (const { value } of objects.XCConfigurationList[widget.buildConfigurationList].buildConfigurations) {
        const settings = objects.XCBuildConfiguration[value].buildSettings;
        expect(settings).toMatchObject({ MARKETING_VERSION: "2.1.0", CURRENT_PROJECT_VERSION: 42 });
        expect(settings.PRODUCT_BUNDLE_IDENTIFIER).toContain(app.ios.bundleIdentifier + ".widget");
      }
      const files = (target: any, phase: string) => target.buildPhases.flatMap(({ value }: any) =>
        (objects[phase]?.[value]?.files ?? []).map((f: any) => objects.PBXBuildFile[f.value].fileRef));
      const paths = (target: any, phase = "PBXSourcesBuildPhase") => files(target, phase).map((id: string) =>
        objects.PBXFileReference[id].path.replaceAll('"', "").split("/").pop());
      expect(paths(host)).toEqual(expect.arrayContaining(["LockBridge.swift", "WidgetStore.swift", "WidgetBridge.swift", "WidgetBridge.m"]));
      expect(paths(host)).not.toContain("HomeWidget.swift");
      expect(paths(widget).sort()).toEqual(["HomeWidget.swift", "WidgetStore.swift"]);
      expect(paths(widget, "PBXResourcesBuildPhase")).toEqual(["Localizable.xcstrings", "PrivacyInfo.xcprivacy"]);
      expect(readFileSync(join(dir, "BraavoWidget", "PrivacyInfo.xcprivacy"), "utf8")).toContain("<string>1C8F.1</string>");
      expect(files(host, "PBXCopyFilesBuildPhase")).toContain(widget.productReference);
      expect(host.dependencies).toHaveLength(2);
      const group = `group.${app.ios.bundleIdentifier}.widget`;
      const read = (name: string) => readFileSync(join(dir, "BraavoWidget", name), "utf8");
      expect(read("WidgetStore.swift")).toContain(`"${group}"`);
      expect(read("WidgetStore.swift")).not.toContain("__WIDGET_GROUP__");
      expect(read("BraavoWidget.entitlements")).toContain(`<string>${group}</string>`);
      const { strings } = JSON.parse(read("Localizable.xcstrings"));
      for (const word of WORDS) {
        expect(Object.keys(strings[word].localizations).sort()).toEqual(Object.keys(labels).sort());
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has a text for every language of the app", () => {
    expect(Object.keys(labels).sort()).toEqual(SUPPORTED_LOCALES.map(code => code === "es-419" ? "es" : code).sort());
    for (const words of Object.values<Record<string, string>>(labels)) {
      expect(Object.keys(words)).toEqual(WORDS);
      for (const word of Object.values(words)) expect(word.trim()).not.toBe("");
      expect(words["AsOf %@"].split("%@")).toHaveLength(2);
      // Each state has words of its own.
      expect(new Set(Object.values(words)).size).toBe(WORDS.length);
    }
  });

  it("the widget draws only texts that are translated, and every reason the app sends is known to it", () => {
    const view = readFileSync("native/home-widget/HomeWidget.swift", "utf8");
    const store = readFileSync("native/home-widget/WidgetStore.swift", "utf8");
    const drawn = [...view.matchAll(/Text\("(\w+)/g)].map(m => m[1]);
    expect([...new Set(drawn)].sort()).toEqual(WORDS.filter(w => w !== "About").map(w => w.split(" ")[0]).sort());
    const cases = store.match(/case (never.*)/)![1].split(", ");
    const sent = readFileSync("lib/homeWidget.ts", "utf8").match(/type WidgetWhy = (.*);/)![1].split(" | ").map(w => JSON.parse(w));
    expect(cases).toEqual(expect.arrayContaining(sent));
    expect(view).toContain(".supportedFamilies([.systemSmall, .systemMedium])");
  });

  it.runIf(swift)("the stored note says a number for 30 minutes only and never invents one (real Swift)", () => {
    const dir = mkdtempSync(join(tmpdir(), "home-widget-check-"));
    try {
      const out = join(dir, "check");
      execFileSync("xcrun", ["swiftc", "-parse-as-library", "native/home-widget/WidgetStore.swift", "scripts/check-home-widget.swift", "-o", out]);
      expect(execFileSync(out, { encoding: "utf8" })).toBe("home widget: ok\n");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it.runIf(swift)("the app's side writes only for an open reading and tells the system the end of a push once (real Swift)", () => {
    const dir = mkdtempSync(join(tmpdir(), "home-widget-bridge-"));
    const group = `test.${randomUUID()}`;
    try {
      const swiftc = (...args: string[]) => execFileSync("xcrun", ["swiftc", "-parse-as-library", ...args], { stdio: "pipe" });
      for (const name of ["UIKit", "WidgetKit"]) {
        swiftc("-emit-library", "-static", "-emit-module", "-module-name", name, `scripts/home-widget-host/${name}.swift`,
          "-emit-module-path", join(dir, name + ".swiftmodule"), "-o", join(dir, `lib${name}.a`));
      }
      writeFileSync(join(dir, "WidgetStore.swift"), readFileSync("native/home-widget/WidgetStore.swift", "utf8").replace("__WIDGET_GROUP__", group));
      const out = join(dir, "check");
      swiftc("-I", dir, "-L", dir, "-lUIKit", "-lWidgetKit", join(dir, "WidgetStore.swift"),
        "native/home-widget/WidgetBridge.swift", "scripts/check-home-widget-bridge.swift", "-o", out);
      expect(execFileSync(out, { encoding: "utf8" })).toBe("home widget bridge: ok\n");
    } finally {
      spawnSync("defaults", ["delete", group]);
      rmSync(join(homedir(), "Library/Preferences", group + ".plist"), { force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
