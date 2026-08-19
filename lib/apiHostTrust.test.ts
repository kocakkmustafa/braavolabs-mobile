import { describe, it, expect } from "vitest";
import {
  assertApiBaseTrusted,
  isDevelopmentBuild,
  UntrustedApiHostError,
  OFFICIAL_API_HOSTS,
} from "./apiHostTrust";

/**
 * BR-P0-004 — mobile custom-host credential safety.
 *
 * These pin the two gaps in the previous api.ts guard: the `preview` profile
 * (which distributes real builds to real testers) was never checked, and no
 * host check existed at all.
 */
const PROD = { env: "production", mock: false, dev: false };
const PREVIEW = { env: "preview", mock: false, dev: false };
const DEV = { env: "development", mock: true, dev: true };

describe("assertApiBaseTrusted", () => {
  it("accepts the shipped production/preview base from eas.json", () => {
    expect(() => assertApiBaseTrusted("https://api.braavolabs.com/api/v1", PROD)).not.toThrow();
    expect(() => assertApiBaseTrusted("https://api.braavolabs.com/api/v1", PREVIEW)).not.toThrow();
  });

  it("accepts every official host", () => {
    for (const h of OFFICIAL_API_HOSTS) {
      expect(() => assertApiBaseTrusted(`https://${h}/api/v1`, PROD)).not.toThrow();
    }
  });

  it("REJECTS an unrecognised HTTPS host in production", () => {
    expect(() => assertApiBaseTrusted("https://attacker.test/api/v1", PROD)).toThrow(
      UntrustedApiHostError,
    );
  });

  it("REJECTS an unrecognised host in PREVIEW too — preview ships to real testers", () => {
    // The old guard keyed on EXPO_PUBLIC_ENV === "production", so preview
    // builds were entirely unchecked despite going out to humans.
    expect(() => assertApiBaseTrusted("https://attacker.test/api/v1", PREVIEW)).toThrow(
      UntrustedApiHostError,
    );
    expect(() => assertApiBaseTrusted("http://192.168.1.164:8080/api/v1", PREVIEW)).toThrow(
      UntrustedApiHostError,
    );
  });

  it("REJECTS plaintext HTTP to an official host in production", () => {
    expect(() => assertApiBaseTrusted("http://api.braavolabs.com/api/v1", PROD)).toThrow(
      UntrustedApiHostError,
    );
  });

  it("rejects lookalike hosts (exact equality, not suffix)", () => {
    for (const bad of [
      "https://api.braavolabs.com.evil.test/api/v1",
      "https://evil-braavolabs.com/api/v1",
      "https://notbraavolabs.com/api/v1",
    ]) {
      expect(() => assertApiBaseTrusted(bad, PROD)).toThrow(UntrustedApiHostError);
    }
  });

  it("allows a LAN dev server over http ONLY in a development build", () => {
    // eas.json's development profile really does use http://192.168.1.164:8080.
    expect(() => assertApiBaseTrusted("http://192.168.1.164:8080/api/v1", DEV)).not.toThrow();
    expect(() => assertApiBaseTrusted("http://localhost:8080/api/v1", DEV)).not.toThrow();
    expect(() => assertApiBaseTrusted("http://10.0.0.5:8080/api/v1", DEV)).not.toThrow();
    expect(() => assertApiBaseTrusted("http://172.16.3.9:8080/api/v1", DEV)).not.toThrow();
  });

  it("does NOT let a development build reach an arbitrary public host over http", () => {
    // Dev leniency is for loopback/LAN only — it is not a blanket bypass.
    expect(() => assertApiBaseTrusted("http://attacker.test/api/v1", DEV)).toThrow(
      UntrustedApiHostError,
    );
  });

  it("rejects a public IP that merely looks private-adjacent", () => {
    expect(() => assertApiBaseTrusted("http://172.32.0.1:8080/api/v1", DEV)).toThrow(
      UntrustedApiHostError,
    );
    expect(() => assertApiBaseTrusted("http://192.169.1.1:8080/api/v1", DEV)).toThrow(
      UntrustedApiHostError,
    );
  });

  it("rejects a malformed URL or a non-http scheme", () => {
    expect(() => assertApiBaseTrusted("not a url", PROD)).toThrow(UntrustedApiHostError);
    expect(() => assertApiBaseTrusted("file:///etc/passwd", PROD)).toThrow(UntrustedApiHostError);
  });

  it("names the origin, not the full URL, so a token in a query string is not echoed", () => {
    let msg = "";
    try {
      assertApiBaseTrusted("https://attacker.test/api/v1?token=SECRETVALUE", PROD);
    } catch (e) { msg = (e as Error).message; }
    expect(msg).toContain("https://attacker.test");
    expect(msg).not.toContain("SECRETVALUE");
  });
});

describe("isDevelopmentBuild", () => {
  it("is true for mock, __DEV__, or env=development", () => {
    expect(isDevelopmentBuild({ mock: true })).toBe(true);
    expect(isDevelopmentBuild({ dev: true })).toBe(true);
    expect(isDevelopmentBuild({ env: "development" })).toBe(true);
  });
  it("is false for preview and production", () => {
    expect(isDevelopmentBuild(PREVIEW)).toBe(false);
    expect(isDevelopmentBuild(PROD)).toBe(false);
  });
});
