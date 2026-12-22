const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');
const { isDeepStrictEqual } = require('node:util');

const BEGIN = '// @generated begin braavo-scene-lifecycle';
const END = '// @generated end braavo-scene-lifecycle';
const FACTORY = '  var reactNativeFactory: RCTReactNativeFactory?';
const PROPERTIES = `${FACTORY}\n  var braavoLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?`;
const LEGACY_START = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif`;
const DEFERRED_START = '    // The scene owns window creation and starts the existing Expo factory.\n    braavoLaunchOptions = launchOptions';

// Keep scene support in the existing AppDelegate compilation unit. This avoids
// adding a generated file without also adding it to the Xcode application target.
const SCENE_DELEGATE = `${BEGIN}
class BraavoSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate {
    guard let delegate = UIApplication.shared.delegate as? AppDelegate else {
      preconditionFailure("Missing Braavo application delegate")
    }
    return delegate
  }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let delegate = appDelegate

    // A disconnected single scene can reconnect without creating a second RN root.
    if let existingWindow = delegate.window {
      existingWindow.windowScene = windowScene
      window = existingWindow
      existingWindow.makeKeyAndVisible()
      forwardConnections(connectionOptions)
      return
    }

    guard let factory = delegate.reactNativeFactory else {
      preconditionFailure("Missing Braavo React Native factory")
    }
    var launchOptions = delegate.braavoLaunchOptions ?? [:]
    delegate.braavoLaunchOptions = nil
    if let context = connectionOptions.urlContexts.first {
      launchOptions[.url] = context.url
      launchOptions[.sourceApplication] = context.options.sourceApplication
      launchOptions[.annotation] = context.options.annotation
    }
    if let activity = connectionOptions.userActivities.first {
      launchOptions[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity
      ]
    }
    if let shortcut = connectionOptions.shortcutItem {
      launchOptions[.shortcutItem] = shortcut
    }

    // Populate ExpoLinking's initial URL before JS starts. RN reads the same cold
    // URL/activity from launchOptions; there is no additional direct RN dispatch.
    forwardURLsAndActivities(connectionOptions)
    let sceneWindow = UIWindow(windowScene: windowScene)
    window = sceneWindow
    delegate.window = sceneWindow
    factory.startReactNative(
      withModuleName: "main",
      in: sceneWindow,
      launchOptions: launchOptions)
    forwardShortcut(connectionOptions.shortcutItem)
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      forwardURL(context)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate.application(
      UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate.applicationWillResignActive(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate.applicationDidEnterBackground(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate.applicationWillEnterForeground(UIApplication.shared)
  }

  func windowScene(
    _ windowScene: UIWindowScene,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    appDelegate.application(
      UIApplication.shared, performActionFor: shortcutItem, completionHandler: completionHandler)
  }

  private func forwardURL(_ context: UIOpenURLContext) {
    var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
    if let source = context.options.sourceApplication { options[.sourceApplication] = source }
    if let annotation = context.options.annotation { options[.annotation] = annotation }
    _ = appDelegate.application(UIApplication.shared, open: context.url, options: options)
  }

  private func forwardURLsAndActivities(_ options: UIScene.ConnectionOptions) {
    for context in options.urlContexts {
      forwardURL(context)
    }
    for activity in options.userActivities {
      _ = appDelegate.application(
        UIApplication.shared, continue: activity, restorationHandler: { _ in })
    }
  }

  private func forwardShortcut(_ shortcut: UIApplicationShortcutItem?) {
    guard let shortcut else { return }
    appDelegate.application(
      UIApplication.shared, performActionFor: shortcut, completionHandler: { _ in })
  }

  private func forwardConnections(_ options: UIScene.ConnectionOptions) {
    forwardURLsAndActivities(options)
    forwardShortcut(options.shortcutItem)
  }
}
${END}`;

function count(contents, value) {
  return contents.split(value).length - 1;
}

// Expo 58 templates already ship the scene lifecycle (ExpoAppSceneDelegate owns the
// window and starts React Native). Only that exact shape is passed through.
function isTemplateScene(contents) {
  return count(contents, 'ExpoReactNativeFactoryProvider') === 1 &&
    count(contents, 'class AppDelegate: ExpoAppDelegate') === 1 &&
    !/startReactNative|UIWindow\(frame|BraavoSceneDelegate|braavoLaunchOptions|braavo-scene-lifecycle/.test(contents);
}

function applySceneLifecycle(contents) {
  if (isTemplateScene(contents)) return contents;
  if (count(contents, BEGIN) || count(contents, END)) {
    if (count(contents, BEGIN) !== 1 || count(contents, END) !== 1 ||
        !contents.endsWith(`\n${SCENE_DELEGATE}\n`)) {
      throw new Error('Scene lifecycle has modified, malformed or duplicate markers.');
    }
    // Validate the reverse transform too, so partial edits never pass as generated.
    const prefix = contents.slice(0, -(SCENE_DELEGATE.length + 2));
    if (count(prefix, PROPERTIES) !== 1 || count(prefix, DEFERRED_START) !== 1) {
      throw new Error('Scene lifecycle generated anchors were modified.');
    }
    const original = prefix.replace(PROPERTIES, FACTORY).replace(DEFERRED_START, LEGACY_START);
    if (applySceneLifecycle(original) !== contents) {
      throw new Error('Scene lifecycle generated content is not deterministic.');
    }
    return contents;
  }
  if (count(contents, FACTORY) !== 1 || count(contents, LEGACY_START) !== 1 ||
      count(contents, 'factory.startReactNative(') !== 1 ||
      count(contents, 'public class AppDelegate: ExpoAppDelegate {') !== 1 ||
      /BraavoSceneDelegate|braavoLaunchOptions|UISceneSession|UIWindowSceneDelegate/.test(contents)) {
    throw new Error('Scene lifecycle requires exactly one unmodified Expo54 startup and factory anchor.');
  }
  return contents.replace(FACTORY, PROPERTIES).replace(LEGACY_START, DEFERRED_START) + `\n${SCENE_DELEGATE}\n`;
}

const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [{
      UISceneConfigurationName: 'Braavo Default',
      UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).BraavoSceneDelegate',
    }],
  },
};

const TEMPLATE_SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [{
      UISceneConfigurationName: 'Default Configuration',
      UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
    }],
  },
};

// `templateScene` is the AppDelegate decision (true: Expo 58 template, false: Expo 54
// transform, undefined: not known yet). The Info.plist must agree with it, otherwise
// the scene would name a delegate class that does not exist (black screen at launch).
function applySceneManifest(info, templateScene) {
  const existing = info.UIApplicationSceneManifest === undefined
    ? undefined
    : JSON.parse(JSON.stringify(info.UIApplicationSceneManifest));
  if (existing !== undefined && isDeepStrictEqual(existing, TEMPLATE_SCENE_MANIFEST)) {
    if (templateScene === false) {
      throw new Error('Scene lifecycle found the Expo template manifest next to a transformed AppDelegate.');
    }
    return info;
  }
  if (templateScene === true) {
    throw new Error('Scene lifecycle found the Expo template AppDelegate without its scene manifest.');
  }
  // Expo parses plist dictionaries with null prototypes; compare their data.
  if (existing !== undefined && !isDeepStrictEqual(existing, SCENE_MANIFEST)) {
    throw new Error('Scene lifecycle refuses to replace an existing scene manifest.');
  }
  return { ...info, UIApplicationSceneManifest: structuredClone(SCENE_MANIFEST) };
}

function withSceneLifecycle(config) {
  let templateScene;
  config = withAppDelegate(config, (mod) => {
    if (mod.modResults.language !== 'swift') {
      throw new Error('Scene lifecycle requires the Swift Expo54 AppDelegate.');
    }
    templateScene = isTemplateScene(mod.modResults.contents);
    mod.modResults.contents = applySceneLifecycle(mod.modResults.contents);
    return mod;
  });
  return withInfoPlist(config, (mod) => {
    mod.modResults = applySceneManifest(mod.modResults, templateScene);
    return mod;
  });
}

module.exports = withSceneLifecycle;
module.exports.applySceneLifecycle = applySceneLifecycle;
module.exports.applySceneManifest = applySceneManifest;
