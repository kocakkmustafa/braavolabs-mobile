#!/usr/bin/env node
// Local preparation only. This script never builds/signs native code or uploads.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--output-dir' || !path.isAbsolute(args[1])) {
  console.error('Usage: node scripts/export-production-offline.cjs --output-dir /absolute/new/output');
  process.exit(2);
}
const output = path.resolve(args[1]);
const parent = fs.realpathSync(path.dirname(output));
if (fs.existsSync(output) || parent === root || parent.startsWith(root + path.sep)) {
  console.error('Choose a new output directory outside the source checkout. Existing output is preserved.');
  process.exit(2);
}
const git = (...argv) => {
  const p = spawnSync('git', argv, { cwd: root, encoding: 'utf8' });
  if (p.status !== 0) throw new Error('Cannot read source identity.');
  return p.stdout.trim();
};
if (git('status', '--porcelain=v1', '--untracked-files=all')) {
  console.error('Commit or otherwise resolve your own source changes before exporting. No files were changed.');
  process.exit(2);
}
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const eas = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8'));
const profile = eas.build.production.env;
if (profile.EXPO_PUBLIC_MOCK !== '0' || profile.EXPO_PUBLIC_ENV !== 'production' ||
    profile.EXPO_PUBLIC_API_URL !== 'https://api.braavolabs.com/api/v1') {
  throw new Error('The local production profile must select the real, official production service.');
}
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith('EXPO_PUBLIC_')) delete env[key];
}
fs.mkdirSync(output);
const cache = path.join(output, 'metro-cache');
fs.mkdirSync(cache);
Object.assign(env, profile, {
  EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1',
  CI: '1', SENTRY_DISABLE_AUTO_UPLOAD: 'true', TMPDIR: cache,
});
const receipt = {
  started: new Date().toISOString(), sourceCommit: git('rev-parse', 'HEAD'),
  sourceTree: git('rev-parse', 'HEAD^{tree}'),
  scope: 'Offline Hermes/assets; local eas.json production env; no account/provider/Sentry event, native compile/signing, EAS build or upload',
  localProductionEnvNames: Object.keys(profile).sort(),
  remoteEasEnvironmentFetched: false, ambientPublicEnvAndDotenvUsed: false,
  freshOwnedCache: cache, sharedCacheCleared: false,
  inputSha256: Object.fromEntries([
    'package.json', 'app.json', 'eas.json', 'pnpm-lock.yaml', 'babel.config.js',
    'metro.config.js', 'PrivacyInfo.xcprivacy', 'scripts/export-production-offline.cjs',
  ].map(name => [name, sha(path.join(root, name))])), platforms: [],
};
const receiptPath = path.join(output, 'receipt.json');
const save = () => fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
function filesIn(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return filesIn(absolute, relative);
    if (!entry.isFile()) throw new Error('Unexpected non-file bundle output.');
    return [{ path: relative, bytes: fs.statSync(absolute).size, sha256: sha(absolute) }];
  });
}
save();
let failed = false;
for (const platform of ['ios', 'android']) {
  const destination = path.join(output, platform);
  const log = path.join(output, platform + '.log');
  const fd = fs.openSync(log, 'wx');
  let child;
  try {
    child = spawnSync(process.execPath, [
      path.join(root, 'node_modules/expo/bin/cli'), 'export', '--platform', platform,
      '--output-dir', destination, '--max-workers', '2',
    ], { cwd: root, env, stdio: ['ignore', fd, fd], timeout: 240000 });
  } finally { fs.closeSync(fd); }
  const files = fs.existsSync(destination) ? filesIn(destination) : [];
  const bundles = files.filter(file => file.path.endsWith('.hbc'));
  const body = bundles.length === 1 ? fs.readFileSync(path.join(destination, bundles[0].path)) : Buffer.alloc(0);
  const check = {
    officialApiPresent: body.includes(Buffer.from(profile.EXPO_PUBLIC_API_URL)),
    configuredSentryDsnPresent: !profile.EXPO_PUBLIC_SENTRY_DSN || body.includes(Buffer.from(profile.EXPO_PUBLIC_SENTRY_DSN)),
  };
  const passed = child.status === 0 && bundles.length === 1 && Object.values(check).every(Boolean);
  receipt.platforms.push({ platform, exit: child.status, signal: child.signal, passed, bundles, check, files });
  save();
  if (!passed) { failed = true; break; }
}
receipt.finished = new Date().toISOString();
receipt.trackedSourceCleanAfter = !git('status', '--porcelain=v1', '--untracked-files=all');
receipt.passed = !failed && receipt.trackedSourceCleanAfter;
save();
console.log(JSON.stringify({ receipt: receiptPath, sourceCommit: receipt.sourceCommit, passed: receipt.passed,
  platforms: receipt.platforms.map(({ platform, passed, bundles, check }) => ({ platform, passed, bundles, check })),
}, null, 2));
process.exitCode = receipt.passed ? 0 : 1;
