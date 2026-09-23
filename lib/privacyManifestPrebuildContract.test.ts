import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

function arrayForKey(plist: string, key: string): string {
  const keyIndex = plist.indexOf(`<key>${key}</key>`);
  if (keyIndex < 0) throw new Error(`Missing plist key: ${key}`);

  const arrayStart = plist.indexOf("<array", keyIndex);
  if (arrayStart < 0) throw new Error(`Missing array for plist key: ${key}`);

  const tags = /<array(?:\s[^>]*)?\s*\/>|<array(?:\s[^>]*)?>|<\/array>/g;
  tags.lastIndex = arrayStart;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = tags.exec(plist))) {
    if (match[0].endsWith("/>") && depth === 0) return match[0];
    if (match[0].startsWith("</")) depth -= 1;
    else depth += 1;
    if (depth === 0) return plist.slice(arrayStart, tags.lastIndex);
  }

  throw new Error(`Unclosed array for plist key: ${key}`);
}

function stringsForKey(plist: string, key: string): string[] {
  return [...arrayForKey(plist, key).matchAll(/<string>([^<]+)<\/string>/g)]
    .map((match) => match[1])
    .sort();
}

type CollectedEntry = {
  NSPrivacyCollectedDataType: string;
  NSPrivacyCollectedDataTypeLinked: boolean;
  NSPrivacyCollectedDataTypeTracking: boolean;
  NSPrivacyCollectedDataTypePurposes: string[];
};

function normalizeCollected(entries: CollectedEntry[] | undefined) {
  return (entries ?? [])
    .map((entry) => ({
      type: entry.NSPrivacyCollectedDataType,
      linked: entry.NSPrivacyCollectedDataTypeLinked,
      tracking: entry.NSPrivacyCollectedDataTypeTracking,
      purposes: [...entry.NSPrivacyCollectedDataTypePurposes].sort(),
    }))
    .sort((a, b) => a.type.localeCompare(b.type));
}

function collectedFromPlist(plist: string) {
  const array = arrayForKey(plist, "NSPrivacyCollectedDataTypes");
  return [...array.matchAll(/<dict>([\s\S]*?)<\/dict>/g)]
    .map(([, dict]) => ({
      type: dict.match(
        /<key>NSPrivacyCollectedDataType<\/key>\s*<string>([^<]+)<\/string>/,
      )?.[1],
      linked: /<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\s*\/>/.test(
        dict,
      ),
      tracking: !/<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\s*\/>/.test(
        dict,
      ),
      purposes: stringsForKey(dict, "NSPrivacyCollectedDataTypePurposes"),
    }))
    .sort((a, b) => (a.type ?? "").localeCompare(b.type ?? ""));
}

const SOURCE_PROVEN_COLLECTED_DATA = [
  "NSPrivacyCollectedDataTypeUserID",
  "NSPrivacyCollectedDataTypePurchaseHistory",
  "NSPrivacyCollectedDataTypeOtherUserContent",
  "NSPrivacyCollectedDataTypeProductInteraction",
].map((type) => ({
  type,
  linked: true,
  tracking: false,
  purposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
}));

describe("Expo iOS privacy-manifest prebuild contract", () => {
  const rootManifest = read("PrivacyInfo.xcprivacy");
  const appConfig = JSON.parse(read("app.json")) as {
    expo: {
      ios: {
        privacyManifests: {
          NSPrivacyTracking: boolean;
          NSPrivacyTrackingDomains: string[];
          NSPrivacyAccessedAPITypes: Array<{
            NSPrivacyAccessedAPIType: string;
            NSPrivacyAccessedAPITypeReasons: string[];
          }>;
          NSPrivacyCollectedDataTypes?: CollectedEntry[];
        };
      };
    };
  };
  const config = appConfig.expo.ios.privacyManifests;

  it("keeps the tracked Expo config in semantic parity with the root contract", () => {
    expect(normalizeCollected(config.NSPrivacyCollectedDataTypes)).toEqual(
      collectedFromPlist(rootManifest),
    );
    expect(config.NSPrivacyTracking).toBe(false);
    expect(config.NSPrivacyTrackingDomains).toEqual([]);

    const configAccessed = config.NSPrivacyAccessedAPITypes.flatMap((entry) => [
      entry.NSPrivacyAccessedAPIType,
      ...entry.NSPrivacyAccessedAPITypeReasons,
    ]).sort();
    expect(configAccessed).toEqual(
      stringsForKey(rootManifest, "NSPrivacyAccessedAPITypes"),
    );
  });

  it("does not declare location collection in source or generated manifests", () => {
    expect(JSON.stringify(config)).not.toMatch(/Location/);
    expect(rootManifest).not.toMatch(/Location/);
  });

  it("declares only the additional source-proven linked app-functionality data", () => {
    const configCollected = normalizeCollected(config.NSPrivacyCollectedDataTypes);
    const rootCollected = collectedFromPlist(rootManifest);

    expect(configCollected).toEqual(
      expect.arrayContaining(SOURCE_PROVEN_COLLECTED_DATA),
    );
    expect(rootCollected).toEqual(
      expect.arrayContaining(SOURCE_PROVEN_COLLECTED_DATA),
    );

    const sourceAuthorities = `${JSON.stringify(config)}\n${rootManifest}`;
    expect(sourceAuthorities).not.toMatch(
      /NSPrivacyCollectedDataType(?:PerformanceData|OtherDiagnosticData)/,
    );
  });

  const generatedPath = resolve(
    ROOT,
    "ios/Braavolabs/PrivacyInfo.xcprivacy",
  );
  if (existsSync(generatedPath)) {
    it("clean prebuild generates the same non-tracking collected-data contract", () => {
      const generated = readFileSync(generatedPath, "utf8");
      expect(collectedFromPlist(generated)).toEqual(
        collectedFromPlist(rootManifest),
      );
      expect(generated).toMatch(
        /<key>NSPrivacyTracking<\/key>\s*<false\s*\/>/,
      );
      expect(arrayForKey(generated, "NSPrivacyTrackingDomains")).toMatch(
        /^<array\s*\/>$|^<array[^>]*>\s*<\/array>$/,
      );
      expect(generated).not.toMatch(/Location/);
    });
  }
});
