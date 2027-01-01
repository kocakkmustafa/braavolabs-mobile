import { expect, it, vi } from "vitest";
import { deleteStoredCrashReports } from "./storedCrashReports";

const h = vi.hoisted(() => ({ present: new Set(["cache/sentry", "cache/io.sentry", "cache/SentryCrash", "cache/KSCrash", "cache/images"]) }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  Directory: class {
    path: string;
    constructor(base: string, name: string) { this.path = `${base}/${name}`; }
    get exists() { return h.present.has(this.path); }
    delete() { if (!h.present.delete(this.path)) throw new Error("missing"); }
  },
}));

it("deletes the crash SDK's folders and nothing else", () => {
  deleteStoredCrashReports();
  expect([...h.present]).toEqual(["cache/images"]);
  expect(() => deleteStoredCrashReports()).not.toThrow();
});
