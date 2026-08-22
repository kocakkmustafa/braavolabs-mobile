import { describe, it, expect } from "vitest";
import {
  assertApiBaseTrusted,
  createCustomHostApproval,
  isDevelopmentBuild,
  UntrustedApiHostError,
  OFFICIAL_API_HOSTS,
} from "./apiHostTrust";
import easConfig from "../eas.json";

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
const SHIPPED_API_BASE = easConfig.build.production.env.EXPO_PUBLIC_API_URL;
const HOST_A_FINGERPRINT =
  "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HOST_B_FINGERPRINT =
  "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function malformedTerminalDotUrls(host: string): Array<{
  apiBase: string;
  parsedHostname: string;
}> {
  return [
    { apiBase: `https://${host}../api/v1`, parsedHostname: `${host}..` },
    { apiBase: `https://${host}.../api/v1`, parsedHostname: `${host}...` },
    { apiBase: `https://${host}%2e%2e/api/v1`, parsedHostname: `${host}..` },
    { apiBase: `https://${host}%2E%2E%2E/api/v1`, parsedHostname: `${host}...` },
  ];
}

describe("assertApiBaseTrusted", () => {
  it("accepts the shipped production/preview base from eas.json", () => {
    expect(() => assertApiBaseTrusted(SHIPPED_API_BASE, PROD)).not.toThrow();
    expect(() =>
      assertApiBaseTrusted(easConfig.build.preview.env.EXPO_PUBLIC_API_URL, PREVIEW),
    ).not.toThrow();
  });

  it("accepts every official host", () => {
    for (const h of OFFICIAL_API_HOSTS) {
      expect(() => assertApiBaseTrusted(`https://${h}/api/v1`, PROD)).not.toThrow();
    }
  });

  it("never treats the public marketing origins as credential-bearing API hosts", () => {
    for (const publicOrigin of ["braavolabs.com", "www.braavolabs.com"]) {
      expect(() =>
        assertApiBaseTrusted(`https://${publicOrigin}/api/v1`, PROD),
      ).toThrow(UntrustedApiHostError);
    }
  });

  it("refuses to create custom approvals for public marketing origins", () => {
    for (const publicOrigin of ["braavolabs.com", "www.braavolabs.com"]) {
      expect(() =>
        createCustomHostApproval(
          `https://${publicOrigin}/api/v1`,
          HOST_A_FINGERPRINT,
        ),
      ).toThrow(UntrustedApiHostError);
    }
  });

  it("refuses DNS root-dot aliases of public marketing origins", () => {
    for (const publicOrigin of ["braavolabs.com.", "www.braavolabs.com."]) {
      expect(() =>
        createCustomHostApproval(
          `https://${publicOrigin}/api/v1`,
          HOST_A_FINGERPRINT,
        ),
      ).toThrow(UntrustedApiHostError);
    }
  });

  it("rejects matching pre-existing public-host approvals before credentials", () => {
    let credentialSendCount = 0;

    for (const publicOrigin of ["braavolabs.com", "www.braavolabs.com"]) {
      const approval = {
        origin: `https://${publicOrigin}:443`,
        fingerprint: HOST_A_FINGERPRINT,
      };

      expect(() => {
        assertApiBaseTrusted(`https://${publicOrigin}/api/v1`, PROD, {
          approval,
          presentedFingerprint: HOST_A_FINGERPRINT,
        });
        credentialSendCount += 1;
      }).toThrow(UntrustedApiHostError);
    }

    expect(credentialSendCount).toBe(0);
  });

  it("rejects matching root-dot public-host approvals before credentials", () => {
    let credentialSendCount = 0;

    for (const publicOrigin of ["braavolabs.com.", "www.braavolabs.com."]) {
      const approval = {
        origin: `https://${publicOrigin}:443`,
        fingerprint: HOST_A_FINGERPRINT,
      };

      expect(() => {
        assertApiBaseTrusted(`https://${publicOrigin}/api/v1`, PROD, {
          approval,
          presentedFingerprint: HOST_A_FINGERPRINT,
        });
        credentialSendCount += 1;
      }).toThrow(UntrustedApiHostError);
    }

    expect(credentialSendCount).toBe(0);
  });

  it("refuses raw and percent-encoded multi-dot public-host approvals", () => {
    let approvalCreationCount = 0;

    for (const publicHost of ["braavolabs.com", "www.braavolabs.com"]) {
      for (const { apiBase, parsedHostname } of malformedTerminalDotUrls(publicHost)) {
        expect(new URL(apiBase).hostname).toBe(parsedHostname);
        expect(() => {
          createCustomHostApproval(apiBase, HOST_A_FINGERPRINT);
          approvalCreationCount += 1;
        }).toThrow(UntrustedApiHostError);
      }
    }

    expect(approvalCreationCount).toBe(0);
  });

  it("rejects matching multi-dot public-host approvals before credentials", () => {
    let credentialSendCount = 0;

    for (const publicHost of ["braavolabs.com", "www.braavolabs.com"]) {
      for (const { apiBase, parsedHostname } of malformedTerminalDotUrls(publicHost)) {
        const approval = {
          origin: `https://${parsedHostname}:443`,
          fingerprint: HOST_A_FINGERPRINT,
        };

        expect(() => {
          assertApiBaseTrusted(apiBase, PROD, {
            approval,
            presentedFingerprint: HOST_A_FINGERPRINT,
          });
          credentialSendCount += 1;
        }).toThrow(UntrustedApiHostError);
      }
    }

    expect(credentialSendCount).toBe(0);
  });

  it("does not normalize malformed multi-dot official or custom hosts into trust", () => {
    expect(() =>
      assertApiBaseTrusted("https://api.braavolabs.com../api/v1", PROD),
    ).toThrow(UntrustedApiHostError);

    expect(() =>
      createCustomHostApproval(
        "https://forge-a.example../api/v1",
        HOST_A_FINGERPRINT,
      ),
    ).toThrow(UntrustedApiHostError);

    const malformedApproval = {
      origin: "https://forge-a.example..:443",
      fingerprint: HOST_A_FINGERPRINT,
    };
    expect(() =>
      assertApiBaseTrusted("https://forge-a.example../api/v1", PROD, {
        approval: malformedApproval,
        presentedFingerprint: HOST_A_FINGERPRINT,
      }),
    ).toThrow(UntrustedApiHostError);
  });

  it("preserves a single DNS root dot for an exact non-public custom approval", () => {
    const approval = createCustomHostApproval(
      "https://forge-a.example./api/v1",
      HOST_A_FINGERPRINT,
    );

    expect(() =>
      assertApiBaseTrusted("https://forge-a.example./api/v1", PROD, {
        approval,
        presentedFingerprint: HOST_A_FINGERPRINT,
      }),
    ).not.toThrow();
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

  it("rejects an official hostname on a non-canonical port", () => {
    expect(() =>
      assertApiBaseTrusted("https://api.braavolabs.com:8443/api/v1", PROD),
    ).toThrow(UntrustedApiHostError);
  });

  it("binds custom-host consent to exact scheme + host + effective port + fingerprint", () => {
    const approval = createCustomHostApproval(
      "https://forge-a.example:8443/api/v1",
      HOST_A_FINGERPRINT,
    );

    expect(() =>
      assertApiBaseTrusted("https://forge-a.example:8443/api/v1", PROD, {
        approval,
        presentedFingerprint: HOST_A_FINGERPRINT,
      }),
    ).not.toThrow();

    for (const changedOrigin of [
      "https://forge-b.example:8443/api/v1",
      "https://forge-a.example:9443/api/v1",
      "http://forge-a.example:8443/api/v1",
    ]) {
      expect(() =>
        assertApiBaseTrusted(changedOrigin, PROD, {
          approval,
          presentedFingerprint: HOST_A_FINGERPRINT,
        }),
      ).toThrow(UntrustedApiHostError);
    }

    expect(() =>
      assertApiBaseTrusted("https://forge-a.example:8443/api/v1", PROD, {
        approval,
        presentedFingerprint: HOST_B_FINGERPRINT,
      }),
    ).toThrow(UntrustedApiHostError);
  });

  it("fails closed before credentials when config/env host changes without fresh consent", () => {
    const approval = createCustomHostApproval(
      "https://forge-a.example:8443/api/v1",
      HOST_A_FINGERPRINT,
    );
    let credentialSendCount = 0;
    const sendCredential = (apiBase: string) => {
      assertApiBaseTrusted(apiBase, PROD, {
        approval,
        presentedFingerprint: HOST_A_FINGERPRINT,
      });
      credentialSendCount += 1;
    };

    expect(() => sendCredential("https://env-replaced.example:8443/api/v1")).toThrow(
      UntrustedApiHostError,
    );
    expect(credentialSendCount).toBe(0);
  });

  it("rejects missing or malformed custom-host fingerprint evidence", () => {
    expect(() =>
      createCustomHostApproval("https://forge-a.example:8443/api/v1", "not-a-sha256"),
    ).toThrow(UntrustedApiHostError);

    const approval = createCustomHostApproval(
      "https://forge-a.example:8443/api/v1",
      HOST_A_FINGERPRINT,
    );
    expect(() =>
      assertApiBaseTrusted("https://forge-a.example:8443/api/v1", PROD, { approval }),
    ).toThrow(UntrustedApiHostError);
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
