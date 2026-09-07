import { describe, expect, it } from "vitest";
import app from "../app.json";
import pkg from "../package.json";
import eas from "../eas.json";

describe("native release identity", () => {
  it("keeps package and native app versions aligned", () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(app.expo.version).toBe(pkg.version);
  });

  it("isolates OTA compatibility by the native app version", () => {
    expect(app.expo.runtimeVersion).toEqual({ policy: "appVersion" });
    expect(eas.cli.appVersionSource).toBe("remote");
    expect(eas.build.production.autoIncrement).toBe(true);
  });

  it("keeps the production bundle on the real service", () => {
    expect(app.expo.ios.bundleIdentifier).toBe("com.braavolabs.mobile");
    expect(app.expo.android.package).toBe(app.expo.ios.bundleIdentifier);
    expect(eas.build.production.env.EXPO_PUBLIC_MOCK).toBe("0");
    expect(eas.build.production.env.EXPO_PUBLIC_API_URL).toBe(
      "https://api.braavolabs.com/api/v1",
    );
  });
});
