module.exports = function (api) {
  api.cache(true);

  // Strip every console.* call from production / preview bundles. Two
  // wins:
  //   1. Defence in depth — a `console.log(token)` slipped in during
  //      a future refactor never ships to a real device.
  //   2. Smaller bundle + faster boot (no string interpolation work
  //      for messages no one ever reads).
  //
  // Gated on EXPO_PUBLIC_ENV so EAS preview + production both get the
  // strip while local `expo start` keeps logs intact for debugging.
  const env = process.env.EXPO_PUBLIC_ENV ?? "development";
  const stripConsole = env === "production" || env === "preview";

  return {
    presets: [
      ["babel-preset-expo", { jsxImportSource: "nativewind" }],
      "nativewind/babel",
    ],
    plugins: [
      ...(stripConsole ? ["transform-remove-console"] : []),
      // NOTE: react-native-reanimated/plugin removed for SDK 54 / Reanimated 4.
      // Reanimated 4 + babel-preset-expo auto-configure react-native-worklets;
      // listing the plugin manually causes a duplicate-plugin build failure.
    ],
  };
};
