import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const metroAssets = resolve(dirname(require.resolve("metro/package.json")), "src/Assets.js");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function malformedImages() {
  const icns = Buffer.alloc(16);
  icns.write("icns", 0);
  icns.writeUInt32BE(16, 4);
  icns.write("icp4", 8); // zero entry length must never repeat the same offset

  const heif = Buffer.alloc(24);
  heif.writeUInt32BE(16, 0);
  heif.write("ftyp", 4);
  heif.write("mif1", 8);
  heif.write("free", 20); // trailing zero-length box

  const jxl = Buffer.alloc(40);
  jxl.writeUInt32BE(12, 0);
  jxl.write("JXL ", 4);
  jxl.writeUInt32BE(0x0d0a870a, 8);
  jxl.writeUInt32BE(20, 12);
  jxl.write("ftyp", 16);
  jxl.write("jxl ", 20);
  jxl.write("free", 36); // alternate container shares the same box walker
  return { icns, heif, jxl };
}

describe("Metro image dimension dependency", () => {
  for (const [format, input] of Object.entries(malformedImages())) {
    it(`rejects malformed ${format} through Metro without hanging the bundler`, () => {
      // A parser loop cannot be interrupted by a same-process test timeout.
      // Bound CPU time and memory in a child, while invoking Metro's real caller.
      const child = spawnSync(process.execPath, ["--max-old-space-size=64", "-e", `
        const { getAssetSize } = require(${JSON.stringify(metroAssets)});
        try {
          getAssetSize("png", Buffer.from(${JSON.stringify(input.toString("hex"))}, "hex"), "malformed.png");
          process.exitCode = 2;
        } catch {
          process.stdout.write("rejected");
        }
      `], { encoding: "utf8", timeout: 2000, maxBuffer: 4096 });
      expect(child.error?.message).toBeUndefined();
      expect(child.status).toBe(0);
      expect(child.stdout).toBe("rejected");
    });
  }

  it("preserves Metro's default-import API and dimensions for the real app icon", () => {
    const { getAssetSize } = require(metroAssets);
    const icon = readFileSync(resolve(root, "assets/icon.png"));
    expect(getAssetSize("png", icon, "assets/icon.png")).toEqual({
      width: icon.readUInt32BE(16),
      height: icon.readUInt32BE(20),
    });
  });

  it("reads real asset paths and ZIP-backed buffers through Metro's full asset caller", async () => {
    const { getAssetData } = require(metroAssets);
    const iconPath = resolve(root, "assets/icon.png");
    const icon = readFileSync(iconPath);
    const expected = { width: icon.readUInt32BE(16), height: icon.readUInt32BE(20) };
    const direct = await getAssetData(iconPath, "assets/icon.png", [], "ios", "/assets");
    expect(direct).toMatchObject(expected);

    const temporary = mkdtempSync(resolve(tmpdir(), "braavo-image-assets-"));
    try {
      // Metro's ZIP path branch must keep handing the decoder an in-memory Buffer.
      const zipDir = resolve(temporary, "fixture.zip");
      mkdirSync(zipDir);
      const zipped = resolve(zipDir, "icon.png");
      copyFileSync(iconPath, zipped);
      const fromZip = await getAssetData(zipped, "fixture.zip/icon.png", [], "android", "/assets");
      expect(fromZip).toMatchObject(expected);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });
});
