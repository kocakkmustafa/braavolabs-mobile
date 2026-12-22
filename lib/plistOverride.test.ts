import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// iOS prebuild reads and writes project files through xcode > simple-plist, a CommonJS package that loads
// `plist` with require(). package.json forces plist 5 (GHSA-rwwr-mcmf-whxp), which is ES module only.
const simplePlist = createRequire(import.meta.url)('simple-plist');

const value = {
  CFBundleName: 'Braavo & <ş>',
  Count: 3,
  Ratio: 1.5,
  Enabled: true,
  Disabled: false,
  Empty: '',
  Schemes: ['braavo', { nested: ['a'] }],
};

describe('plist override', () => {
  it('gives simple-plist a plist version without the advisory', () => {
    const lock = readFileSync(join(__dirname, '..', 'pnpm-lock.yaml'), 'utf8');
    const versions = [...lock.matchAll(/^ {2}plist@(\d+)\.(\d+)\.(\d+):$/gm)].map((m) => m.slice(1, 4).map(Number));
    expect(versions.length).toBeGreaterThan(0);
    for (const [major, minor, patch] of versions) {
      expect(major * 1e6 + minor * 1e3 + patch).toBeGreaterThanOrEqual(5_000_001);
    }
  });

  it('builds and parses the same value through simple-plist', () => {
    expect(simplePlist.parse(simplePlist.stringify(value))).toEqual(value);
  });

  it('writes and reads a file, and refuses a broken one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plist-'));
    try {
      const file = join(dir, 'Info.plist');
      simplePlist.writeFileSync(file, value);
      expect(simplePlist.readFileSync(file)).toEqual(value);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(() => simplePlist.parse('<plist><dict><key>a</key>')).toThrow();
  });
});
