import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

it("switches Android's stored freeze records off in the build", async () => {
  expect(JSON.parse(readFileSync("app.json", "utf8")).expo.plugins).toContain("./plugins/withNoAnrReports.cjs");
  const config = require("../plugins/withNoAnrReports.cjs")({ name: "a", slug: "a" });
  const application: any = { $: { "android:name": ".MainApplication" } };
  const next = vi.fn();
  await config.mods.android.manifest({
    modResults: { manifest: { application: [application] } }, modRequest: { nextMod: async (mod: unknown) => { next(mod); return mod; } },
  });
  expect(application["meta-data"]).toEqual([{ $: { "android:name": "io.sentry.anr.enable", "android:value": "false" } }]);
});
