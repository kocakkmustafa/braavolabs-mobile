import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/withLibraryBuildConfig.cjs');
const key = 'android.defaults.buildfeatures.buildconfig';

describe('library BuildConfig default for expo-iap', () => {
  it('adds the property once and keeps other properties', () => {
    const base = [{ type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx2g' }];
    const result = plugin.applyLibraryBuildConfig(base);
    expect(result).toContainEqual(base[0]);
    expect(result.filter((x: { key?: string }) => x.key === key)).toEqual([{ type: 'property', key, value: 'true' }]);
    expect(plugin.applyLibraryBuildConfig(result)).toEqual(result);
  });

  it('replaces a conflicting value', () => {
    const result = plugin.applyLibraryBuildConfig([{ type: 'property', key, value: 'false' }]);
    expect(result).toEqual([{ type: 'property', key, value: 'true' }]);
  });

  it('is registered once, and Android compileSdk matches Expo 58 (37)', () => {
    const app = JSON.parse(readFileSync(resolve('app.json'), 'utf8')).expo;
    expect(app.plugins.filter((x: unknown) => x === './plugins/withLibraryBuildConfig.cjs')).toHaveLength(1);
    const props = app.plugins.find((x: unknown) => Array.isArray(x) && x[0] === 'expo-build-properties')[1];
    expect(props.android.compileSdkVersion).toBe(37);
    expect(props.android.buildToolsVersion).toBe('37.0.0');
  });
});
