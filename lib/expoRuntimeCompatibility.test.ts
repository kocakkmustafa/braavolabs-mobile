import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const readJson = (path: string) =>
  JSON.parse(readFileSync(resolve(ROOT, path), "utf8")) as Record<string, any>;

describe("Expo Metro runtime dependency contract", () => {
  const appPackage = readJson("package.json");
  const expoBundledVersions = readJson("node_modules/expo/bundledNativeModules.json");
  const expoRouterPackage = readJson("node_modules/expo-router/package.json");
  const metroRuntimePackage = readJson("node_modules/@expo/metro-runtime/package.json");

  it("declares the Expo SDK bundled runtime directly at the application root", () => {
    const expectedRuntime = expoBundledVersions["@expo/metro-runtime"];

    expect(expectedRuntime).toBe("~58.0.19");
    expect(appPackage.dependencies["@expo/metro-runtime"]).toBe(expectedRuntime);
  });

  it("installs the runtime family required by Expo Router", () => {
    expect(expoRouterPackage.peerDependencies["@expo/metro-runtime"]).toBe("^58.0.19");
    expect(metroRuntimePackage.version).toMatch(/^58\.0\./);
  });
});
