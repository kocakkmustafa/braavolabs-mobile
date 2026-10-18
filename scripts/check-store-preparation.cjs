const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadAuthority(root) {
  const read = p => fs.readFileSync(path.join(root, p), 'utf8');
  const app = JSON.parse(read('app.json')).expo;
  const iap = read('lib/iap.ts');
  const newBlock = iap.match(/NEW_SALE_SUBSCRIPTION_SKUS\s*=\s*\[([\s\S]*?)\]/)[1];
  const legacyBlock = iap.split('export const LEGACY_SUBSCRIPTION_SKU_MAP')[1].split('};')[0];
  return {
    bundleId: app.ios.bundleIdentifier, version: app.version,
    newSale: [...newBlock.matchAll(/"(com\.braavolabs\.[^"]+)"/g)].map(x => x[1]),
    restoreOnly: [...legacyBlock.matchAll(/"(com\.braavolabs\.[^"]+)":/g)].map(x => x[1]),
    appTypes: app.ios.privacyManifests.NSPrivacyCollectedDataTypes.map(x => x.NSPrivacyCollectedDataType),
    appManifestSha256: crypto.createHash('sha256').update(read('PrivacyInfo.xcprivacy')).digest('hex'),
    sentryPodVersion: read('node_modules/@sentry/react-native/RNSentry.podspec').match(/dependency 'Sentry\/HybridSDK', '([^']+)'/)[1],
  };
}
function validate(copy, privacy, authority) {
  const checks = [];
  const add = (id, pass, details) => checks.push({ id, pass: !!pass, ...(details ? { details } : {}) });
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  add('draft.identity', copy.bundleId === authority.bundleId && copy.version === authority.version);
  add('draft.notRemoteOrReady', copy.status === 'DRAFT_NOT_UPLOADED' && copy.portalWritten === false && copy.releaseReady === false && copy.reviewCredentialsStoredHere === false);
  add('iap.newSaleSourceParity', same(copy.iap.newSaleProducts, authority.newSale));
  add('iap.restoreOnlySourceParity', same(copy.iap.restoreOnlyProducts, authority.restoreOnly));
  add('locales.complete', same(Object.keys(copy.localizations), ['en-US', 'tr-TR']));
  for (const [locale, value] of Object.entries(copy.localizations)) {
    for (const [store, field, limit, bytes] of [
      ['appStore', 'name', 30], ['appStore', 'subtitle', 30], ['appStore', 'promotionalText', 170],
      ['appStore', 'keywords', 100, true], ['appStore', 'description', 4000],
      ['appStore', 'whatsNew', 4000], ['appStore', 'reviewNotes', 4000, true],
      ['playStore', 'name', 30], ['playStore', 'shortDescription', 80], ['playStore', 'fullDescription', 4000],
    ]) {
      const text = value[store][field];
      const length = bytes ? Buffer.byteLength(text, 'utf8') : Array.from(text).length;
      const minimum = store === 'appStore' && field === 'name' ? 2 : 1;
      add(`${locale}.${store}.${field}.limit`, length >= minimum && length <= limit, { length, minimum, limit, unit: bytes ? 'UTF8_BYTES' : 'CODE_POINTS' });
    }
    add(`${locale}.keywords.minimumWordLength`, value.appStore.keywords.split(',').every(x => Array.from(x.trim()).length > 2));
    add(`${locale}.apple.plainText`, !/<\/?[a-z][^>]*>/i.test(value.appStore.description));
    add(`${locale}.apple.platformNames`, !/Google Play/i.test(JSON.stringify(value.appStore)));
    add(`${locale}.play.platformNames`, !/App Store/i.test(JSON.stringify(value.playStore)));
    add(`${locale}.descriptions.contact`, [value.appStore.description, value.playStore.fullDescription].every(x => x.includes(copy.supportEmail) && x.includes(copy.privacyPolicyUrl)));
    add(`${locale}.noFixedPrices`, !/[$€£₺]\s*\d/.test(JSON.stringify(value)));
  }
  add('privacy.sourceManifestHash', privacy.appManifestSha256 === authority.appManifestSha256);
  add('privacy.pinnedSdk', privacy.sdk.pod === 'Sentry/HybridSDK' && privacy.sdk.version === authority.sentryPodVersion && /^[a-f0-9]{64}$/.test(privacy.sdk.manifestSha256));
  const union = [...new Set([...authority.appTypes, ...privacy.sdk.collectedTypes])];
  add('privacy.sourceAndSdkCoverage', same(privacy.categories.map(x => x.type), union));
  add('privacy.noDuplicateTypes', new Set(privacy.categories.map(x => x.type)).size === privacy.categories.length);
  add('privacy.draftOnly', privacy.status === 'DRAFT_SOURCE_AND_PINNED_SDK_NOT_FINAL_BINARY' && privacy.finalBinaryVerified === false && privacy.portalWritten === false && privacy.ownerReviewRequired === true);
  add('privacy.noTrackingClaimChange', privacy.categories.every(x => x.tracking === false));
  return checks;
}
module.exports = { loadAuthority, validate };
if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const copy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/listing-draft.json'), 'utf8'));
  const privacy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/privacy-draft.json'), 'utf8'));
  const checks = validate(copy, privacy, loadAuthority(root));
  const result = { utc: new Date().toISOString(), scope: 'Local draft limits and source/pinned-SDK contracts only; no portal or real-account acceptance', passed: checks.every(x => x.pass), checks };
  const args = process.argv.slice(2);
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--report' || !path.isAbsolute(args[1])) throw new Error('Usage: --report /absolute/report.json');
    fs.writeFileSync(args[1], JSON.stringify(result, null, 2) + '\n');
  }
  console.log(JSON.stringify({ passed: result.passed, checks: checks.length, failures: checks.filter(x => !x.pass) }, null, 2));
  process.exitCode = result.passed ? 0 : 1;
}
