import { afterEach, expect, it, vi } from "vitest";
import { expo } from "../app.json";

const configure = require("../app.config.js");
const file = "/tmp/synthetic/android-client";
function resolve(value?: string, platform?: string, profile?: string) {
  vi.stubEnv("GOOGLE_SERVICES_JSON", value);
  vi.stubEnv("EAS_BUILD_PLATFORM", platform);
  vi.stubEnv("EAS_BUILD_PROFILE", profile);
  return configure({ config: expo });
}
afterEach(() => vi.unstubAllEnvs());

it("adds only the Android file binding without mutating the static config", () => {
  expect(resolve(file, "android", "production")).toStrictEqual({
    ...expo,
    android: { ...expo.android, googleServicesFile: file },
  });
  expect(expo.android.package).toBe("com.braavolabs.mobile");
  expect(expo.android).not.toHaveProperty("googleServicesFile");
});

it("supports local config evaluation and leaves iOS builds alone", () => {
  expect(resolve()).toBe(expo);
  expect(resolve(file).android.googleServicesFile).toBe(file);
  expect(resolve(file, "ios", "production")).toBe(expo);
});

it("requires the file for Android production", () => {
  expect(() => resolve(undefined, "android", "production")).toThrow(/requires/);
});

it.each(["", "relative.json", '{"fake":true}', "/tmp/\ninvalid", "https://invalid.test"])(
  "rejects invalid file input without echoing it (case %#)",
  (input) => {
    expect(() => resolve(input)).toThrow(
      /^GOOGLE_SERVICES_JSON must be an absolute client file path$/,
    );
  },
);
