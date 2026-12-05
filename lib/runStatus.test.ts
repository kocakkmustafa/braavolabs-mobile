import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import {
  RUN_STATUSES,
  isKnownRunStatus,
  isLiveRunStatus,
  isStoppableRunStatus,
  runStatusLabelKey,
} from "./runStatus";

// BRA-157: Run.status drifted. The platform contract (BRA-115 golden vectors)
// has 7 values; mobile typed 5 and showed the missing ones as raw text or as a
// generic title. The mobile list now equals the contract list, and any value
// outside it renders as a neutral "Unknown", never as raw backend text.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");
const contract = JSON.parse(read("lib/contract/run-statuses.json")) as { sourceSha256: string; runStatuses: string[] };

describe("Run.status contract parity (BRA-115 vectors)", () => {
  it("the mobile list equals the contract list, in order", () => {
    expect([...RUN_STATUSES]).toEqual(contract.runStatuses);
    expect(RUN_STATUSES).toHaveLength(7);
    expect(contract.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("api.ts types Run.status with the shared union, not an inline 5-value copy", () => {
    const api = read("lib/api.ts");
    expect(api).toMatch(/export interface Run \{[\s\S]*?status: RunStatus;/);
    expect(api).not.toContain('status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";');
  });
});

describe("run status helpers", () => {
  it("knows exactly the contract values (strict, upper case)", () => {
    for (const value of contract.runStatuses) expect(isKnownRunStatus(value)).toBe(true);
    for (const value of ["running", "ROLLED_BACK", "EXPIRED", "", " RUNNING", null, undefined, 3, {}]) {
      expect(isKnownRunStatus(value)).toBe(false);
    }
  });

  it("maps every known status to its own label key and anything else to status.unknown", () => {
    expect(runStatusLabelKey("WAITING_APPROVAL")).toBe("status.waiting_approval");
    expect(runStatusLabelKey("RUNNING")).toBe("status.running");
    expect(runStatusLabelKey("CANCELLED")).toBe("status.cancelled");
    for (const value of ["SOMETHING_NEW", "running", "", null, undefined, 7]) {
      expect(runStatusLabelKey(value)).toBe("status.unknown");
    }
  });

  it("live = still moving (polling), stoppable = the existing stop contract; unknown is neither", () => {
    const live = contract.runStatuses.filter(isLiveRunStatus);
    expect(live).toEqual(["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"]);
    expect(contract.runStatuses.filter(isStoppableRunStatus)).toEqual(["RUNNING", "PAUSED", "WAITING_APPROVAL"]);
    for (const value of ["SOMETHING_NEW", "", null, undefined]) {
      expect(isLiveRunStatus(value)).toBe(false);
      expect(isStoppableRunStatus(value)).toBe(false);
    }
  });
});

describe("localized labels", () => {
  it("every known run status has a translated label in all 14 locales; status.unknown too", () => {
    expect(SUPPORTED_LOCALES.length).toBe(14);
    setLocale("en", { persist: false });
    const english = Object.fromEntries(contract.runStatuses.map((s) => [s, t(runStatusLabelKey(s))]));
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      for (const status of contract.runStatuses) {
        const key = runStatusLabelKey(status);
        const text = t(key);
        expect(text, `${locale} ${key}`).not.toBe(key);
        expect(text.trim().length, `${locale} ${key}`).toBeGreaterThan(1);
        expect(text, `${locale} ${key}`).not.toMatch(/\{\w+\}|WAITING_APPROVAL/);
        if (status === "WAITING_APPROVAL" && locale !== "en") expect(text, locale).not.toBe(english[status]);
      }
      expect(t(runStatusLabelKey("SOMETHING_NEW")), locale).not.toBe("status.unknown");
    }
  });
});

describe("screens use the shared helpers", () => {
  it("run detail takes its live/stoppable sets and header label from lib/runStatus", () => {
    const screen = read("app/runs/[id].tsx");
    expect(screen).toContain('from "../../lib/runStatus"');
    expect(screen).not.toContain('const LIVE = [');
    expect(screen).not.toContain('const STOPPABLE = [');
    expect(screen).not.toContain('["RUNNING", "COMPLETED", "PENDING", "PAUSED", "CANCELLED"].includes');
  });

  it("the workflows run list has a dot and colour for WAITING_APPROVAL", () => {
    const screen = read("app/(tabs)/workflows.tsx");
    expect(screen).toMatch(/RUN_DOT[\s\S]*?WAITING_APPROVAL: "paused"/);
    expect(screen).toMatch(/RUN_DOT_COLOR[\s\S]*?WAITING_APPROVAL: colors\.statusPaused/);
  });
});
