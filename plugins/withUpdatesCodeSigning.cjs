// Adds expo-updates code signing to the Expo config when a PUBLIC certificate
// is committed at certs/updates-code-signing.pem. Without the file the config
// is unchanged, so existing builds keep working. See docs/release/ota-code-signing.md.
const path = require("node:path");
const { applyCodeSigning } = require("../scripts/check-updates-signing.cjs");

module.exports = function withUpdatesCodeSigning(config, props) {
  const root = (props && props.root) || path.resolve(__dirname, "..");
  const updates = applyCodeSigning(config.updates, root);
  return updates === config.updates ? config : { ...config, updates };
};
