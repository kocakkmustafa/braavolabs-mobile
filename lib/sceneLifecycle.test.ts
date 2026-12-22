import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/withSceneLifecycle.cjs');
const { applySceneLifecycle, applySceneManifest } = plugin;
// Exact Expo54 generated AppDelegate, captured before the first runtime failure.
const fixture = readFileSync(resolve('lib/fixtures/expo54-AppDelegate.swift'), 'utf8');
const fixture58 = readFileSync(resolve('lib/fixtures/expo58-AppDelegate.swift'), 'utf8');
const begin = '// @generated begin braavo-scene-lifecycle';
const end = '// @generated end braavo-scene-lifecycle';

describe('Expo54 public scene lifecycle generation', () => {
  it('defers startup to a scene while preserving factory and existing delegate overrides', () => {
    const result = applySceneLifecycle(fixture);
    const appDelegate = result.slice(0, result.indexOf(begin));
    expect(appDelegate).not.toContain('factory.startReactNative(');
    expect(appDelegate).not.toContain('UIWindow(frame:');
    expect(appDelegate).toContain('bindReactNativeFactory(factory)');
    expect(appDelegate.match(/return super.application\(application, didFinishLaunchingWithOptions: launchOptions\)/g)).toHaveLength(1);
    expect(appDelegate.slice(appDelegate.indexOf('  // Linking API'))).toBe(fixture.slice(fixture.indexOf('  // Linking API')) + '\n');
    expect(result).toContain('UIWindow(windowScene: windowScene)');
    expect(result.match(/factory.startReactNative\(/g)).toHaveLength(1);
  });

  it('seeds cold links and preserves the shared window before starting RN', () => {
    const scene = applySceneLifecycle(fixture).split(begin)[1];
    const start = scene.indexOf('factory.startReactNative(');
    expect(scene.indexOf('forwardURLsAndActivities(connectionOptions)')).toBeLessThan(start);
    expect(scene.indexOf('delegate.window = sceneWindow')).toBeLessThan(start);
    expect(scene).toContain('launchOptions[.url] = context.url');
    expect(scene).toContain('UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType');
    expect(scene).toContain('"UIApplicationLaunchOptionsUserActivityKey": activity');
    expect(scene).toContain('delegate.braavoLaunchOptions = nil');
    expect(scene).not.toContain('RCTLinkingManager');
    expect(scene).not.toContain('NotificationCenter');
    expect(scene).not.toContain('super.application');
  });

  it('reuses a disconnected single scene window and root before the startup path', () => {
    const scene = applySceneLifecycle(fixture).split(begin)[1];
    const reuse = scene.slice(scene.indexOf('if let existingWindow'), scene.indexOf('guard let factory'));
    expect(reuse).toContain('existingWindow.windowScene = windowScene');
    expect(reuse).toContain('window = existingWindow');
    expect(reuse).toContain('existingWindow.makeKeyAndVisible()');
    expect(reuse).toContain('forwardConnections(connectionOptions)');
    expect(reuse).toContain('return');
    expect(reuse).not.toContain('startReactNative');
  });

  it('forwards all four scene state transitions through the existing Expo delegate', () => {
    const scene = applySceneLifecycle(fixture).split(begin)[1];
    for (const event of ['DidBecomeActive', 'WillResignActive', 'DidEnterBackground', 'WillEnterForeground']) {
      expect(scene).toContain(`func scene${event}(_ scene: UIScene) {\n    appDelegate.application${event}(UIApplication.shared)\n  }`);
    }
    expect(scene).toContain('completionHandler: completionHandler');
    expect(scene).toContain('forwardShortcut(connectionOptions.shortcutItem)');
  });

  it('is byte deterministic across repeated prebuilds', () => {
    const once = applySceneLifecycle(fixture);
    expect(applySceneLifecycle(once)).toBe(once);
    expect(applySceneLifecycle(applySceneLifecycle(once))).toBe(once);
  });

  it.each([
    '', fixture + fixture,
    fixture.replace('in: window,', 'in: anotherWindow,'),
    fixture.replace('var reactNativeFactory:', 'var renamedFactory:'),
    fixture + '\nclass BraavoSceneDelegate {}\n',
    fixture.replace('public class AppDelegate:', 'public class OtherDelegate:'),
    fixture + '\nfactory.startReactNative()\n',
  ])('rejects missing, ambiguous or changed templates', (input) => {
    expect(() => applySceneLifecycle(input)).toThrow('exactly one');
  });

  it('rejects damaged, duplicate, stray and modified generated regions', () => {
    const once = applySceneLifecycle(fixture);
    for (const input of [once.replace(end, ''), once + begin, once + end, once + once, once.replace('withModuleName: "main"', 'withModuleName: "other"')]) {
      expect(() => applySceneLifecycle(input)).toThrow('markers');
    }
    expect(() => applySceneLifecycle(once.replace('braavoLaunchOptions = launchOptions', 'braavoLaunchOptions = nil'))).toThrow('anchors');
  });

  it('adds a single-scene manifest and preserves unrelated Info.plist values', () => {
    const info = { CFBundleURLTypes: [{ CFBundleURLSchemes: ['braavolabs'] }], NSCameraUsageDescription: 'existing' };
    const result = applySceneManifest(info);
    expect(result).toMatchObject(info);
    expect(info).not.toHaveProperty('UIApplicationSceneManifest');
    expect(result.UIApplicationSceneManifest).toEqual({
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [{
          UISceneConfigurationName: 'Braavo Default',
          UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).BraavoSceneDelegate',
        }],
      },
    });
    expect(applySceneManifest(result)).toEqual(result);
  });

  it('accepts the installed Expo plist serializer/parser round trip', () => {
    const plist = require('@expo/plist').default;
    const own = applySceneManifest({ CFBundleName: 'Braavolabs' });
    const parsed = plist.parse(plist.build(own));
    expect(Object.getPrototypeOf(parsed.UIApplicationSceneManifest)).toBeNull();
    expect(applySceneManifest(parsed)).toEqual(own);
    parsed.UIApplicationSceneManifest.unownedField = true;
    expect(() => applySceneManifest(parsed)).toThrow('existing scene manifest');
  });

  it.each([null, {}, { UIApplicationSupportsMultipleScenes: true }])('refuses to overwrite an unknown scene manifest', (manifest) => {
    expect(() => applySceneManifest({ UIApplicationSceneManifest: manifest })).toThrow('existing scene manifest');
  });

  it('uses actual registered Expo Swift and Info.plist mods', async () => {
    const config = plugin({ name: 'fixture', slug: 'fixture' });
    const result = await config.mods.ios.appDelegate({
      ...config,
      modResults: { path: '/fixture/AppDelegate.swift', language: 'swift', contents: fixture },
      modRequest: { projectRoot: process.cwd(), platform: 'ios', modName: 'appDelegate' },
    });
    expect(result.modResults.contents).toBe(applySceneLifecycle(fixture));
    const plist = await config.mods.ios.infoPlist({
      ...config, modResults: { CFBundleName: 'Braavolabs' },
      modRequest: { projectRoot: process.cwd(), platform: 'ios', modName: 'infoPlist' },
    });
    expect(plist.modResults).toEqual(applySceneManifest({ CFBundleName: 'Braavolabs' }));
    await expect(config.mods.ios.appDelegate({
      ...config,
      modResults: { path: '/fixture/AppDelegate.mm', language: 'objc', contents: fixture },
      modRequest: { projectRoot: process.cwd(), platform: 'ios', modName: 'appDelegate' },
    })).rejects.toThrow('Swift Expo54');
  });

  it('registers only an iOS plugin without changing the app minimum or Android settings', () => {
    const app = JSON.parse(readFileSync(resolve('app.json'), 'utf8')).expo;
    expect(app.plugins.filter((x: unknown) => x === './plugins/withSceneLifecycle.cjs')).toHaveLength(1);
    const config = plugin({ name: 'fixture', slug: 'fixture' });
    expect(config.mods.android).toBeUndefined();
    expect(Object.keys(config.mods.ios).sort()).toEqual(['appDelegate', 'infoPlist']);
  });

  it('leaves the Expo 58 template scene lifecycle untouched (prebuild no longer fails)', () => {
    expect(applySceneLifecycle(fixture58)).toBe(fixture58);
    const manifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: { UIWindowSceneSessionRoleApplication: [{
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
      }] },
    };
    const template = { CFBundleName: 'Braavolabs', UIApplicationSceneManifest: manifest };
    expect(applySceneManifest(template)).toBe(template);
    expect(() => applySceneManifest({ UIApplicationSceneManifest: { ...manifest, extra: 1 } })).toThrow('existing scene manifest');
    expect(() => applySceneLifecycle(fixture58 + '\nfactory.startReactNative()\n')).toThrow('exactly one');
  });

  it('keeps the AppDelegate and Info.plist decisions in agreement', () => {
    const manifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: { UIWindowSceneSessionRoleApplication: [{
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
      }] },
    };
    // Expo 58 AppDelegate without the template manifest: would name a missing class.
    expect(() => applySceneManifest({ CFBundleName: 'x' }, true)).toThrow('without its scene manifest');
    // Expo 54 transform next to the template manifest: Braavo delegate would never run.
    expect(() => applySceneManifest({ UIApplicationSceneManifest: manifest }, false)).toThrow('transformed AppDelegate');
    // Unknown order keeps the previous behavior.
    expect(applySceneManifest({ CFBundleName: 'x' }, undefined).UIApplicationSceneManifest).toBeDefined();
    // A generated marker from another plugin does not disable the template pass-through.
    expect(applySceneLifecycle(fixture58 + '\n// @generated begin other\n// @generated end other\n'))
      .toBe(fixture58 + '\n// @generated begin other\n// @generated end other\n');
  });
});
