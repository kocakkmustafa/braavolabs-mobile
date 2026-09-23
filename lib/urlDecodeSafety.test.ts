import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const router = createRequire(require.resolve("expo-router/package.json"));
const queryPath = router.resolve("query-string");
const queryRequire = createRequire(queryPath);
const decoderPath = queryRequire.resolve("decode-uri-component");

describe("Expo Router URL decoder dependency", () => {
  it("preserves the real query-string namespace caller for UTF-8 and repeated values", () => {
    const query = router("query-string");
    expect({ ...query.parse("name=%C4%B0stanbul&phrase=hello+world&list=a&list=b") }).toEqual({
      name: "İstanbul", phrase: "hello world", list: ["a", "b"],
    });
    expect(query.parse("url=https%3A%2F%2Fexample.test%2Fpath").url).toBe("https://example.test/path");
  });

  it("exports the same decoder to CommonJS require and an ESM default import", () => {
    // A native Node child avoids a test transform hiding an incompatible export.
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { createRequire } from 'node:module';
      import decoder from ${JSON.stringify(pathToFileURL(decoderPath).href)};
      const require = createRequire(${JSON.stringify(import.meta.url)});
      const cjs = require(${JSON.stringify(decoderPath)});
      if (decoder !== cjs || decoder('%C4%B0stanbul') !== 'İstanbul') process.exit(2);
      process.stdout.write('compatible');
    `], { encoding: "utf8", timeout: 2000, maxBuffer: 4096 });
    expect(child.error?.message).toBeUndefined();
    expect(child.status).toBe(0);
    expect(child.stdout).toBe("compatible");
  });

  it("bounds malformed percent-encoded state parsing through the router dependency", () => {
    const child = spawnSync(process.execPath, ["--max-old-space-size=64", "-e", `
      const query = require(${JSON.stringify(queryPath)});
      const output = query.parse('state=' + '%E0%A4'.repeat(8192));
      if (typeof output.state !== 'string') process.exit(2);
      process.stdout.write('bounded');
    `], { encoding: "utf8", timeout: 2000, maxBuffer: 4096 });
    expect(child.error?.message).toBeUndefined();
    expect(child.status).toBe(0);
    expect(child.stdout).toBe("bounded");
  });
});
