import { defineConfig } from "vitest/config";

/**
 * Unit-test config for PURE TypeScript logic only (the offline-routing decision
 * layer, E8). Deliberately minimal:
 *
 * - environment "node": these tests never touch React Native, Expo, Metro, a
 *   simulator, or a device. The routing decision is a pure function of booleans
 *   + a path string.
 * - include scoped to lib/**: app/ screens pull in react-native / expo-router
 *   and are out of this tier (they are covered by the on-device acceptance gate,
 *   not by node-env unit tests).
 * - passWithNoTests is false on purpose (YENI-3): a run that matches zero test
 *   files must exit non-zero so a mis-scoped include/filter cannot pass CI silently.
 *
 * NOTE: lib/api.ts transitively imports react-native (via lib/i18n.ts), whose
 * source ships Flow types that node cannot parse. Tests that import api.ts must
 * `vi.mock("./i18n", ...)` — api.ts's ONLY import is "./i18n", so mocking that
 * single edge fully severs the react-native chain. offlineRouting.ts has no such
 * import and needs no mock.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
    passWithNoTests: false,
    // BRA-069: include unimported screens and components in the denominator.
    // Only --coverage collects this report. No percentage target yet.
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary", "lcovonly"],
      include: ["{app,components,lib}/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}"],
    },
  },
});
