import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/withLibraryBuildConfig.cjs');
const base = 'apply plugin: "expo-root-project"\n';

describe('expo-iap BuildConfig for AGP 9', () => {
  it('appends one block scoped to expo-iap and keeps the file', () => {
    const result = plugin.applyLibraryBuildConfig(base);
    expect(result.startsWith(base.trimEnd())).toBe(true);
    expect(result).toContain("sp.name == 'expo-iap'");
    expect(result).toContain('sp.android.buildFeatures.buildConfig = true');
    expect(result).not.toContain('android.defaults.buildfeatures');
  });

  it('is deterministic across repeated prebuilds', () => {
    const once = plugin.applyLibraryBuildConfig(base);
    expect(plugin.applyLibraryBuildConfig(once)).toBe(once);
  });

  it('rejects malformed or duplicate markers', () => {
    const once = plugin.applyLibraryBuildConfig(base);
    expect(() => plugin.applyLibraryBuildConfig(once + once)).toThrow('markers');
    expect(() => plugin.applyLibraryBuildConfig(once.replace('// @generated end', '// end'))).toThrow('markers');
  });

  it('is registered once, and Android compileSdk matches Expo 58 (37)', () => {
    const app = JSON.parse(readFileSync(resolve('app.json'), 'utf8')).expo;
    expect(app.plugins.filter((x: unknown) => x === './plugins/withLibraryBuildConfig.cjs')).toHaveLength(1);
    const props = app.plugins.find((x: unknown) => Array.isArray(x) && x[0] === 'expo-build-properties')[1];
    expect(props.android.compileSdkVersion).toBe(37);
    expect(props.android.buildToolsVersion).toBe('37.0.0');
    // No store-facing change: targetSdk and app version stay as they were.
    expect(props.android.targetSdkVersion).toBe(36);
    expect(app.version).toBe('1.2.0');
  });
});
