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

type CompatTable = Record<string, Record<string, { "react-native": string[]; "react-native-worklets": string[] }>>;

// Matches "0.13.x" / "0.86" style entries from Reanimated's compatibility table.
function matchesRange(version: string, range: string) {
  const parts = version.split(".");
  const want = range.split(".");
  return want.every((part, index) => part === "x" || part === parts[index]);
}

function isCompatiblePair(table: CompatTable["fabric"], reanimated: string, worklets: string, reactNative: string) {
  const [major, minor] = reanimated.split(".");
  const entry = table[`${major}.${minor}.x`] ?? table[`${major}.x`];
  if (!entry) return false;
  return entry["react-native-worklets"].some((range) => matchesRange(worklets, range))
    && entry["react-native"].some((range) => matchesRange(reactNative, range));
}

describe("Reanimated and Worklets version pair", () => {
  const appPackage = readJson("package.json");
  const reanimatedPackage = readJson("node_modules/react-native-reanimated/package.json");
  const workletsPackage = readJson("node_modules/react-native-worklets/package.json");
  const compatibility = readJson("node_modules/react-native-reanimated/compatibility.json") as CompatTable;
  const pinnedReanimated = appPackage.dependencies["react-native-reanimated"] as string;
  const pinnedWorklets = appPackage.dependencies["react-native-worklets"] as string;
  const pinnedReactNative = appPackage.dependencies["react-native"] as string;

  it("pins both packages to exact versions that match what is installed", () => {
    expect(pinnedReanimated).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pinnedWorklets).toMatch(/^\d+\.\d+\.\d+$/);
    expect(reanimatedPackage.version).toBe(pinnedReanimated);
    expect(workletsPackage.version).toBe(pinnedWorklets);
  });

  it("keeps the pinned Worklets inside the range Reanimated declares as a peer", () => {
    expect(matchesRange(pinnedWorklets, reanimatedPackage.peerDependencies["react-native-worklets"])).toBe(true);
  });

  it("is listed as a compatible pair for the pinned React Native in the bundled table", () => {
    expect(isCompatiblePair(compatibility.fabric, pinnedReanimated, pinnedWorklets, pinnedReactNative)).toBe(true);
  });

  it("rejects mismatched pairs", () => {
    expect(isCompatiblePair(compatibility.fabric, pinnedReanimated, "0.12.0", pinnedReactNative)).toBe(false);
    expect(isCompatiblePair(compatibility.fabric, pinnedReanimated, "0.14.0", pinnedReactNative)).toBe(false);
    expect(matchesRange("0.12.0", reanimatedPackage.peerDependencies["react-native-worklets"])).toBe(false);
  });
});
