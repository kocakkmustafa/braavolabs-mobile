const expoConfig = require("eslint-config-expo/flat");

// BRA-141: warn-only mode. Every rule that ships as "error" is downgraded to
// "warn" so the gate reports without blocking; flip back after the backlog is
// cleared.
const warnOnly = expoConfig.map((cfg) => {
  if (!cfg.rules) return cfg;
  const rules = {};
  for (const [name, value] of Object.entries(cfg.rules)) {
    const level = Array.isArray(value) ? value[0] : value;
    const isError = level === "error" || level === 2;
    rules[name] = isError ? (Array.isArray(value) ? ["warn", ...value.slice(1)] : "warn") : value;
  }
  return { ...cfg, rules };
});

module.exports = [
  ...warnOnly,
  { ignores: ["node_modules/**", "android/**", "ios/**", ".expo/**", "dist/**", "native-locales/**", "coverage/**"] },
];
