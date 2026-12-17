const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadAuthority, validate, validateStoreForms, draftVersionWithinApp, parseSentryPod } = require('./check-store-preparation.cjs');
const root = path.resolve(__dirname, '..');
const originalCopy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/listing-draft.json'), 'utf8'));
const originalPrivacy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/privacy-draft.json'), 'utf8'));
const originalPlay = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/play-data-safety-draft.json'), 'utf8'));
const originalIap = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/iap-declaration-draft.json'), 'utf8'));
const authority = loadAuthority(root);
test('current EN/TR draft matches source and field contracts', () => {
  assert.deepEqual(validate(originalCopy, originalPrivacy, authority).filter(x => !x.pass), []);
});
for (const [name, mutate, expected] of [
  ['UTF-8 keywords exceed byte limit despite fewer than 100 characters', c => { c.localizations['tr-TR'].appStore.keywords = 'ö'.repeat(51); }, 'tr-TR.appStore.keywords.limit'],
  ['one-character Apple app name is rejected', c => { c.localizations['en-US'].appStore.name = 'B'; }, 'en-US.appStore.name.limit'],
  ['legacy product accidentally offered for new sale', c => { c.iap.newSaleProducts = ['com.braavolabs.creator.monthly']; }, 'iap.newSaleSourceParity'],
  ['other-store name leaks into Apple copy', c => { c.localizations['en-US'].appStore.description += ' Google Play'; }, 'en-US.apple.platformNames'],
  ['unverified fixed price appears', c => { c.localizations['en-US'].appStore.promotionalText = 'Individual for $19'; }, 'en-US.noFixedPrices'],
  ['draft incorrectly claims release ready', c => { c.releaseReady = true; }, 'draft.notRemoteOrReady'],
]) {
  test(name, () => { const c = structuredClone(originalCopy); mutate(c); assert.ok(validate(c, originalPrivacy, authority).some(x => x.id === expected && !x.pass)); });
}
test('missing purchase-history category is detected', () => {
  const p = structuredClone(originalPrivacy); p.categories = p.categories.filter(x => !x.type.endsWith('PurchaseHistory'));
  assert.ok(validate(originalCopy, p, authority).some(x => x.id === 'privacy.sourceAndSdkCoverage' && !x.pass));
});
for (const [name, suffix, change] of [
  ['unlinked device identifier', 'DeviceID', { linked: false }],
  ['missing app purpose', 'EmailAddress', { purposes: [] }],
  ['missing app origin on overlapping crash data', 'CrashData', { origins: ['Sentry ' + originalPrivacy.sdk.version] }],
  ['missing SDK origin on overlapping crash data', 'CrashData', { origins: ['app'] }],
  ['SDK-only type attributed to app', 'PerformanceData', { origins: ['app'] }],
]) {
  test(`App Privacy rejects ${name} even when type coverage is unchanged`, () => {
    const p = structuredClone(originalPrivacy);
    Object.assign(p.categories.find(x => x.type === 'NSPrivacyCollectedDataType' + suffix), change);
    const failures = validate(originalCopy, p, authority).filter(x => !x.pass);
    assert.deepEqual(failures.map(x => x.id), ['privacy.categoryParity']);
  });
}
test('App Privacy detects source tracking changes with an unchanged draft', () => {
  const source = structuredClone(authority);
  source.appCategories[0].NSPrivacyCollectedDataTypeTracking = true;
  assert.ok(validate(originalCopy, originalPrivacy, source).some(x => x.id === 'privacy.categoryParity' && !x.pass));
});
test('a duplicate Expo category cannot mask a conflicting entry', () => {
  const source = structuredClone(authority);
  source.appCategories.unshift({ ...source.appCategories[0], NSPrivacyCollectedDataTypeTracking: true });
  assert.ok(validate(originalCopy, originalPrivacy, source).some(x => x.id === 'privacy.noDuplicateTypes' && !x.pass));
});
test('AI transfer not covered by a declared App Privacy type is detected', () => {
  const p = structuredClone(originalPrivacy); p.categories = p.categories.filter(x => x.type !== p.aiProviderTransfer.coveredBy);
  assert.ok(validate(originalCopy, p, authority).some(x => x.id === 'privacy.aiTransferDecision' && !x.pass));
});
test('native SDK version change invalidates the old privacy draft', () => {
  assert.ok(validate(originalCopy, originalPrivacy, { ...authority, sentryPodVersion: 'changed' }).some(x => x.id === 'privacy.pinnedSdk' && !x.pass));
});
test('Play Data Safety and IAP declaration drafts match source', () => {
  assert.deepEqual(validateStoreForms(originalPlay, originalIap, authority).filter(x => !x.pass), []);
});
for (const [name, mutate, expected] of [
  ['purchase history dropped from Data Safety', (p) => { p.dataTypes = p.dataTypes.filter(x => x.type !== 'Purchase history'); }, 'play.coversAccountAndPurchase'],
  ['Data Safety claims portal write', (p) => { p.portalWritten = true; }, 'play.draftOnly'],
  ['price drifts from the K-14 decision', (_p, i) => { i.newSale.price.usd = '19.00'; }, 'iap.declaration.ownerDecision'],
  ['free trial added against K-14', (_p, i) => { i.newSale.price.freeTrial = true; }, 'iap.declaration.ownerDecision'],
  ['subscription group renamed', (_p, i) => { i.newSale.appStore.subscriptionGroup = 'Plans'; }, 'iap.declaration.ownerDecision'],
  ['declaration claims the console was written', (_p, i) => { i.portalWritten = true; }, 'iap.declaration.clientAndPortal'],
  ['AI transfer counted as sharing against K-13', (p) => { p.sharing.aiProviderTransfer.countsAsSharing = true; }, 'play.aiTransferDecision'],
  ['Groq dropped from the company-key path', (p) => { p.sharing.aiProviderTransfer.paths[0].provider = 'Anthropic'; }, 'play.aiTransferDecision'],
  ['BYOK path dropped from the AI transfer record', (p) => { p.sharing.aiProviderTransfer.paths = p.sharing.aiProviderTransfer.paths.slice(0, 1); }, 'play.aiTransferDecision'],
  ['legacy SKU missing from restore-only list', (_p, i) => { i.restoreOnly.productIds = i.restoreOnly.productIds.slice(1); }, 'iap.declaration.restoreOnlyCovers'],
]) {
  test(name, () => { const p = structuredClone(originalPlay); const i = structuredClone(originalIap); mutate(p, i); assert.ok(validateStoreForms(p, i, authority).some(x => x.id === expected && !x.pass)); });
}
test('sending the device name again invalidates the Data Safety draft', () => {
  assert.ok(validateStoreForms(originalPlay, originalIap, { ...authority, sendsDeviceName: true }).some(x => x.id === 'play.deviceNameNotSent' && !x.pass));
});
test('microphone without the voice declaration is detected', () => {
  const p = structuredClone(originalPlay); p.dataTypes = p.dataTypes.filter(x => x.type !== 'Voice or sound recordings');
  assert.ok(validateStoreForms(p, originalIap, authority).some(x => x.id === 'play.microphoneMatchesVoiceDeclaration' && !x.pass));
});
test('voice declared as stored audio is detected', () => {
  const p = structuredClone(originalPlay); p.dataTypes.find(x => x.type === 'Voice or sound recordings').ephemeral = false;
  assert.ok(validateStoreForms(p, originalIap, authority).some(x => x.id === 'play.microphoneMatchesVoiceDeclaration' && !x.pass));
});
test('blocking the microphone again without dropping the declaration is detected', () => {
  const blocked = { ...authority, androidBlocked: [...authority.androidBlocked, 'android.permission.RECORD_AUDIO'] };
  assert.ok(validateStoreForms(originalPlay, originalIap, blocked).some(x => x.id === 'play.microphoneMatchesVoiceDeclaration' && !x.pass));
});
test('a location permission invalidates the not-collected claim', () => {
  assert.ok(validateStoreForms(originalPlay, originalIap, { ...authority, androidPermissions: [...authority.androidPermissions, 'android.permission.ACCESS_FINE_LOCATION'] }).some(x => x.id === 'play.notCollectedMatchesPermissions' && !x.pass));
});
test('draft version is bounded by app.json: same or older passes, newer or malformed fails', () => {
  assert.equal(draftVersionWithinApp('1.2.0', '1.2.0'), true);
  assert.equal(draftVersionWithinApp('1.1.9', '1.2.0'), true);
  assert.equal(draftVersionWithinApp('1.10.0', '1.9.0'), false);
  assert.equal(draftVersionWithinApp('1.2.1', '1.2.0'), false);
  assert.equal(draftVersionWithinApp('2.0.0', '1.9.9'), false);
  assert.equal(draftVersionWithinApp('1.2', '1.2.0'), false);
  assert.equal(draftVersionWithinApp(undefined, '1.2.0'), false);
});
const aheadOfApp = () => { const [ma, mi, pa] = authority.version.split('.').map(Number); return `${ma}.${mi}.${pa + 1}`; };
test('listing draft claiming a version ahead of app.json is detected', () => {
  const c = structuredClone(originalCopy); c.version = aheadOfApp();
  assert.ok(validate(c, originalPrivacy, authority).some(x => x.id === 'draft.identity' && !x.pass));
});
test('listing draft for another bundle is detected', () => {
  const c = structuredClone(originalCopy); c.bundleId = 'com.example.other';
  assert.ok(validate(c, originalPrivacy, authority).some(x => x.id === 'draft.identity' && !x.pass));
});
test('Data Safety draft claiming a version ahead of app.json is detected', () => {
  const p = structuredClone(originalPlay); p.version = aheadOfApp();
  assert.ok(validateStoreForms(p, originalIap, authority).some(x => x.id === 'play.identity' && !x.pass));
});
test('Data Safety draft for another package is detected', () => {
  const p = structuredClone(originalPlay); p.packageName = 'com.example.other';
  assert.ok(validateStoreForms(p, originalIap, authority).some(x => x.id === 'play.identity' && !x.pass));
});
test('native Sentry SDK is read from both podspec layouts and a missing pin fails loudly', () => {
  assert.deepEqual(parseSentryPod("  s.dependency 'Sentry/HybridSDK', '8.56.1'\n"), { pod: 'Sentry/HybridSDK', version: '8.56.1' });
  assert.deepEqual(parseSentryPod("  sentry_cocoa_version = '9.29.3'\n"), { pod: 'Sentry', version: '9.29.3' });
  assert.throws(() => parseSentryPod("s.dependency 'React-Core'\n"), /native Sentry SDK version not found/);
});
test('native SDK pod change invalidates the old privacy draft', () => {
  assert.ok(validate(originalCopy, originalPrivacy, { ...authority, sentryPod: 'Sentry/HybridSDK' }).some(x => x.id === 'privacy.pinnedSdk' && !x.pass));
});

for (const locale of ['en-US', 'tr-TR']) {
  const check = (draft, source) => validate(draft, originalPrivacy, source)
    .find(item => item.id === locale + '.apple.minimumIOS')?.pass;
  test(locale + ' states the iPhone minimum from the current Expo target', () => {
    assert.equal(authority.minimumIOS, '17.0');
    assert.equal(check(originalCopy, authority), true);
    assert.equal(check(originalCopy, { ...authority, minimumIOS: '17.1' }), false);
    assert.equal(check(originalCopy, { ...authority, minimumIOS: undefined }), false);
  });
  test(locale + ' rejects omitted, stale, partial and conflicting compatibility claims', () => {
    for (const change of [
      text => text.replace(/iOS [\d.]+/, ''),
      text => text.replace('iOS 17.0', 'iOS 16.0'),
      text => text.replace('iOS 17.0', 'iOS 17.0.1'),
      text => text + '\nRequires iOS 18.0 or later.',
    ]) {
      const copy = structuredClone(originalCopy);
      const listing = copy.localizations[locale].appStore;
      listing.description = change(listing.description);
      assert.equal(check(copy, authority), false);
    }
  });
}
