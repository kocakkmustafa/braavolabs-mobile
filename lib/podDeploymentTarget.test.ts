import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const withPodDeploymentTargetFloor = require('../plugins/withPodDeploymentTargetFloor.cjs');
const { applyPodDeploymentTargetFloor } = require('../plugins/withPodDeploymentTargetFloor.cjs') as {
  applyPodDeploymentTargetFloor: (contents: string) => string;
};
const app = JSON.parse(readFileSync(resolve('app.json'), 'utf8')).expo;
const fixture = `platform :ios, podfile_properties['ios.deploymentTarget'] || '15.1'
target 'Braavolabs' do
  post_install do |installer|
    react_native_post_install(
      installer,
      config[:reactNativePath],
      :mac_catalyst_enabled => false,
      :ccache_enabled => ccache_enabled?(podfile_properties),
    )
    preserve_another_hook(installer)
  end
end
`;

describe('iOS Pod deployment target generation', () => {
  it('runs after React Native and preserves the original hooks', () => {
    const result = applyPodDeploymentTargetFloor(fixture);
    expect(result.indexOf('braavo_floor =')).toBeGreaterThan(result.indexOf(':ccache_enabled'));
    expect(result.indexOf('braavo_floor =')).toBeLessThan(result.indexOf('preserve_another_hook'));
    const withoutBlock = result.replace(/^    # @generated begin braavo-pod-deployment-target-floor\n[\s\S]*?^    # @generated end braavo-pod-deployment-target-floor\n/m, '');
    expect(withoutBlock).toBe(fixture);
  });

  it('is deterministic across repeated prebuilds', () => {
    const once = applyPodDeploymentTargetFloor(fixture);
    expect(applyPodDeploymentTargetFloor(once)).toBe(once);
    expect(applyPodDeploymentTargetFloor(applyPodDeploymentTargetFloor(once))).toBe(once);
  });

  it.each(['', fixture.replace('react_native_post_install(', 'changed_post_install('), fixture + fixture])(
    'fails closed when the expected post-install anchor is missing or ambiguous', (contents) => {
      expect(() => applyPodDeploymentTargetFloor(contents)).toThrow('exactly one');
    },
  );

  it('rejects damaged or duplicate generated regions', () => {
    const once = applyPodDeploymentTargetFloor(fixture);
    expect(() => applyPodDeploymentTargetFloor(once.replace('# @generated end braavo-pod-deployment-target-floor', ''))).toThrow('markers');
    expect(() => applyPodDeploymentTargetFloor(once + once)).toThrow('markers');
    expect(() => applyPodDeploymentTargetFloor(once + '# @generated begin braavo-pod-deployment-target-floor')).toThrow('markers');
    expect(() => applyPodDeploymentTargetFloor(once + '# @generated end braavo-pod-deployment-target-floor')).toThrow('markers');
  });

  it('accepts the actual Expo Podfile language identifier through the registered mod', async () => {
    const { IOSConfig } = require('expo/config-plugins');
    // Expo infers rb for an extensionless Podfile, not the word ruby.
    const directory = mkdtempSync(join(tmpdir(), 'braavo-pod-fixture-'));
    try {
      const path = join(directory, 'Podfile');
      writeFileSync(path, fixture);
      const modResults = IOSConfig.Paths.getFileInfo(path);
      expect(modResults.language).toBe('rb');
      const config = withPodDeploymentTargetFloor({ name: 'fixture', slug: 'fixture' });
      const result = await config.mods.ios.podfile({
        ...config, modResults,
        modRequest: { projectRoot: process.cwd(), platform: 'ios', modName: 'podfile' },
      });
      expect(result.modResults.contents).toBe(applyPodDeploymentTargetFloor(fixture));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects an unsupported language through the registered mod', async () => {
    const config = withPodDeploymentTargetFloor({ name: 'fixture', slug: 'fixture' });
    await expect(config.mods.ios.podfile({
      ...config,
      modResults: { path: '/fixture/Podfile', language: 'swift', contents: fixture },
      modRequest: { projectRoot: process.cwd(), platform: 'ios', modName: 'podfile' },
    })).rejects.toThrow('Ruby Podfile');
  });

  it('registers the plugin after the existing app minimum configuration', () => {
    const propertyIndex = app.plugins.findIndex((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties');
    expect(app.plugins[propertyIndex][1].ios.deploymentTarget).toBe('17.0');
    expect(app.plugins.indexOf('./plugins/withPodDeploymentTargetFloor.cjs')).toBeGreaterThan(propertyIndex);
  });

  it('blocks the unused Expo template overlay permission without dropping existing denials', () => {
    expect(app.android.blockedPermissions).toEqual(expect.arrayContaining([
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.RECORD_AUDIO',
      'android.permission.CAMERA',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.READ_CONTACTS',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
    ]));
  });
});
