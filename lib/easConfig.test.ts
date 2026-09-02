import { describe, expect, it } from "vitest";
import easConfig from "../eas.json";
import { assertApiBaseTrusted } from "./apiHostTrust";

describe("EAS API URL contract", () => {
  it("derives preview and production trust checks from eas.json", () => {
    for (const profileName of ["preview", "production"] as const) {
      const profile = easConfig.build[profileName];
      const apiBase = profile.env.EXPO_PUBLIC_API_URL;
      const parsed = new URL(apiBase);

      expect(parsed.protocol).toBe("https:");
      expect(parsed.pathname).toBe("/api/v1");
      expect(profile.env.EXPO_PUBLIC_ENV).toBe(profileName);
      expect(profile.env.EXPO_PUBLIC_MOCK).toBe("0");
      expect(() =>
        assertApiBaseTrusted(apiBase, {
          env: profile.env.EXPO_PUBLIC_ENV,
          mock: profile.env.EXPO_PUBLIC_MOCK === "1",
          dev: false,
        }),
      ).not.toThrow();
    }
  });

  it("keeps preview and production on one EAS-owned API origin", () => {
    const preview = new URL(easConfig.build.preview.env.EXPO_PUBLIC_API_URL);
    const production = new URL(easConfig.build.production.env.EXPO_PUBLIC_API_URL);

    expect(preview.origin).toBe(production.origin);
  });
});
