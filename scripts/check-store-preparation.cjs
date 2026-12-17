const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// The native Sentry SDK the iOS build pulls in. @sentry/react-native 7.x pinned the
// `Sentry/HybridSDK` CocoaPod; 8.x stages the sentry-cocoa xcframework from
// `sentry_cocoa_version` (the `Sentry` pod left CocoaPods trunk after 9.19.1).
function parseSentryPod(podspec) {
  const hybrid = podspec.match(/dependency 'Sentry\/HybridSDK', '([^']+)'/);
  if (hybrid) return { pod: 'Sentry/HybridSDK', version: hybrid[1] };
  const xcframework = podspec.match(/^\s*sentry_cocoa_version\s*=\s*'([^']+)'/m);
  if (xcframework) return { pod: 'Sentry', version: xcframework[1] };
  throw new Error('RNSentry.podspec: native Sentry SDK version not found');
}
function loadAuthority(root) {
  const read = p => fs.readFileSync(path.join(root, p), 'utf8');
  const app = JSON.parse(read('app.json')).expo;
  const iap = read('lib/iap.ts');
  const newBlock = iap.match(/NEW_SALE_SUBSCRIPTION_SKUS\s*=\s*\[([\s\S]*?)\]/)[1];
  const legacyBlock = iap.split('export const LEGACY_SUBSCRIPTION_SKU_MAP')[1].split('};')[0];
  const sentry = parseSentryPod(read('node_modules/@sentry/react-native/RNSentry.podspec'));
  return {
    bundleId: app.ios.bundleIdentifier, version: app.version,
    minimumIOS: app.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties')?.[1]?.ios?.deploymentTarget,
    newSale: [...newBlock.matchAll(/"(com\.braavolabs\.[^"]+)"/g)].map(x => x[1]),
    restoreOnly: [...legacyBlock.matchAll(/"(com\.braavolabs\.[^"]+)":/g)].map(x => x[1]),
    appCategories: app.ios.privacyManifests.NSPrivacyCollectedDataTypes,
    appManifestSha256: crypto.createHash('sha256').update(read('PrivacyInfo.xcprivacy')).digest('hex'),
    sentryPod: sentry.pod,
    sentryPodVersion: sentry.version,
    androidPackage: app.android.package,
    androidPermissions: app.android.permissions,
    androidBlocked: app.android.blockedPermissions,
    androidDictation: /DICTATION_PLATFORMS[^=]*=\s*\[[^\]]*"android"/.test(read('lib/voice.ts')),
    sendsDeviceName: !/deviceName: null,/.test(read('lib/notifications.ts')),
    iapSourceHasPrice: /\b19[.,]99\b/.test(iap),
  };
}
// A draft records the app.json version it was prepared against. A version bump
// alone does not change what the app collects or sells; the permission, SKU,
// SDK-pin and manifest bindings catch that. So the draft version must be a valid
// x.y.z that is not ahead of app.json (a draft cannot claim a version that does
// not exist yet), rather than equal to it.
function parseVersion(v) {
  const m = typeof v === 'string' && /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? m.slice(1).map(Number) : null;
}
function draftVersionWithinApp(draftVersion, appVersion) {
  const d = parseVersion(draftVersion);
  const a = parseVersion(appVersion);
  if (!d || !a) return false;
  for (let i = 0; i < 3; i++) if (d[i] !== a[i]) return d[i] < a[i];
  return true;
}
function validate(copy, privacy, authority) {
  const checks = [];
  const add = (id, pass, details) => checks.push({ id, pass: !!pass, ...(details ? { details } : {}) });
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  add('draft.identity', copy.bundleId === authority.bundleId && draftVersionWithinApp(copy.version, authority.version));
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
    const minimum = authority.minimumIOS;
    const requirement = locale === 'tr-TR'
      ? `iPhone için iOS ${minimum} veya daha yeni bir sürüm gerekir.`
      : `iPhone requires iOS ${minimum} or later.`;
    const description = value.appStore.description;
    add(`${locale}.apple.minimumIOS`, typeof minimum === 'string' && /^\d+\.\d+(?:\.\d+)?$/.test(minimum) &&
      description.includes(requirement) && description.match(/\biOS\s+\d/gi)?.length === 1);
    add(`${locale}.apple.plainText`, !/<\/?[a-z][^>]*>/i.test(value.appStore.description));
    add(`${locale}.apple.platformNames`, !/Google Play/i.test(JSON.stringify(value.appStore)));
    add(`${locale}.play.platformNames`, !/App Store/i.test(JSON.stringify(value.playStore)));
    add(`${locale}.descriptions.contact`, [value.appStore.description, value.playStore.fullDescription].every(x => x.includes(copy.supportEmail) && x.includes(copy.privacyPolicyUrl)));
    add(`${locale}.noFixedPrices`, !/[$€£₺]\s*\d/.test(JSON.stringify(value)));
  }
  add('privacy.sourceManifestHash', privacy.appManifestSha256 === authority.appManifestSha256);
  add('privacy.pinnedSdk', privacy.sdk.pod === authority.sentryPod && privacy.sdk.version === authority.sentryPodVersion && /^[a-f0-9]{64}$/.test(privacy.sdk.manifestSha256));
  const appByType = new Map(authority.appCategories.map(x => [x.NSPrivacyCollectedDataType, x]));
  const union = [...new Set([...appByType.keys(), ...privacy.sdk.collectedTypes])];
  add('privacy.sourceAndSdkCoverage', same(privacy.categories.map(x => x.type), union));
  // The SDK inventory supplies types only. Compare linkage, tracking and
  // purposes against Expo for app categories, including shared crash data.
  add('privacy.categoryParity', privacy.categories.every(category => {
    const app = appByType.get(category.type);
    const origins = app ? ['app'] : [];
    if (privacy.sdk.collectedTypes.includes(category.type)) origins.push(`Sentry ${authority.sentryPodVersion}`);
    if (!Array.isArray(category.origins) || !same(category.origins, origins)) return false;
    return !app || (
      category.linked === app.NSPrivacyCollectedDataTypeLinked &&
      category.tracking === app.NSPrivacyCollectedDataTypeTracking &&
      Array.isArray(category.purposes) && same(category.purposes, app.NSPrivacyCollectedDataTypePurposes)
    );
  }));
  add('privacy.noDuplicateTypes', appByType.size === authority.appCategories.length &&
    new Set(privacy.categories.map(x => x.type)).size === privacy.categories.length);
  add('privacy.draftOnly', privacy.status === 'DRAFT_SOURCE_AND_PINNED_SDK_NOT_FINAL_BINARY' && privacy.finalBinaryVerified === false && privacy.portalWritten === false && privacy.ownerReviewRequired === true);
  add('privacy.noTrackingClaimChange', privacy.categories.every(x => x.tracking === false));
  const ai = privacy.aiProviderTransfer;
  add('privacy.aiTransferDecision', ai && ai.decision === 'K-13' && ai.tracking === false && privacy.categories.some(x => x.type === ai.coveredBy && x.linked === true));
  return checks;
}
// Play Data Safety + IAP declaration drafts (2026-10-27): bound to the same
// source authority so a permission, SKU or payload change invalidates them.
function validateStoreForms(play, iap, authority) {
  const checks = [];
  const add = (id, pass, details) => checks.push({ id, pass: !!pass, ...(details ? { details } : {}) });
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const types = play.dataTypes.map(x => x.type);
  add('play.identity', play.packageName === authority.androidPackage && draftVersionWithinApp(play.version, authority.version));
  add('play.draftOnly', play.status === 'DRAFT_SOURCE_BOUND_NOT_FINAL_BINARY' && play.portalWritten === false && play.ownerReviewRequired === true);
  add('play.everyTypeHasEvidence', play.dataTypes.every(x => typeof x.evidence === 'string' && x.evidence.length > 0 && x.purposes.length > 0));
  add('play.noSharingClaimWithoutRationale', play.sharing.anyDataShared === true || play.dataTypes.every(x => x.shared === false) && play.sharing.rationale.length > 0);
  add('play.coversAccountAndPurchase', ['Email address', 'User IDs', 'Purchase history', 'Device or other IDs'].every(t => types.includes(t)));
  add('play.deletionAndTransit', play.overview.encryptedInTransit === true && play.overview.deletionRequestMechanism === true && /^https:\/\//.test(play.overview.deletionWebUrl));
  const sensitive = ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION', 'android.permission.CAMERA', 'android.permission.READ_CONTACTS'];
  add('play.notCollectedMatchesPermissions', sensitive.every(x => !authority.androidPermissions.includes(x) && authority.androidBlocked.includes(x)));
  // Android dictation (2026-11-02): the microphone ships only together with the voice declaration, and the other way round.
  const mic = authority.androidPermissions.includes('android.permission.RECORD_AUDIO') && !authority.androidBlocked.includes('android.permission.RECORD_AUDIO');
  const voice = play.dataTypes.find(x => x.type === 'Voice or sound recordings');
  add('play.microphoneMatchesVoiceDeclaration', mic === authority.androidDictation && mic === !!voice && (!voice || voice.collected === true && voice.shared === false && voice.ephemeral === true && voice.required === false && /lib\/voice\.ts/.test(voice.evidence)));
  add('play.deviceNameNotSent', authority.sendsDeviceName === false);
  add('iap.declaration.newSaleParity', same([iap.newSale.productId], authority.newSale));
  add('iap.declaration.restoreOnlyCovers', authority.restoreOnly.every(x => iap.restoreOnly.productIds.includes(x)) && !iap.restoreOnly.productIds.includes(iap.newSale.productId));
  // Owner decisions K-13 (AI transfer is not sharing) and K-14 (price, trial, group), 2026-10-27.
  const ai = play.sharing.aiProviderTransfer;
  add('play.aiTransferDecision', ai && ai.decision === 'K-13' && ai.countsAsSharing === false && same(ai.paths.map(x => x.path), ['company-key', 'byok']) && ['Anthropic', 'Groq'].every(n => ai.paths.find(x => x.path === 'company-key').provider.includes(n)) && ai.privacyPolicyMustState.length > 0);
  const price = iap.newSale.price;
  add('iap.declaration.ownerDecision', price.decision === 'K-14' && price.decided === true && price.usd === '19.99' && price.freeTrial === false && iap.newSale.appStore.subscriptionGroup === 'Braavolabs' && /^none/.test(iap.newSale.appStore.introOffer));
  add('iap.declaration.clientAndPortal', price.clientHardcodesPrice === false && !authority.iapSourceHasPrice && iap.portalWritten === false);
  return checks;
}
module.exports = { loadAuthority, validate, validateStoreForms, draftVersionWithinApp, parseSentryPod };
if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const copy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/listing-draft.json'), 'utf8'));
  const privacy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/privacy-draft.json'), 'utf8'));
  const play = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/play-data-safety-draft.json'), 'utf8'));
  const iapDraft = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/iap-declaration-draft.json'), 'utf8'));
  const authority = loadAuthority(root);
  const checks = [...validate(copy, privacy, authority), ...validateStoreForms(play, iapDraft, authority)];
  const result = { utc: new Date().toISOString(), scope: 'Local draft limits and source/pinned-SDK contracts only; no portal or real-account acceptance', passed: checks.every(x => x.pass), checks };
  const args = process.argv.slice(2);
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--report' || !path.isAbsolute(args[1])) throw new Error('Usage: --report /absolute/report.json');
    fs.writeFileSync(args[1], JSON.stringify(result, null, 2) + '\n');
  }
  console.log(JSON.stringify({ passed: result.passed, checks: checks.length, failures: checks.filter(x => !x.pass) }, null, 2));
  process.exitCode = result.passed ? 0 : 1;
}
