const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadAuthority, validate } = require('./check-store-preparation.cjs');
const root = path.resolve(__dirname, '..');
const originalCopy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/listing-draft.json'), 'utf8'));
const originalPrivacy = JSON.parse(fs.readFileSync(path.join(root, 'docs/store/privacy-draft.json'), 'utf8'));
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
test('native SDK version change invalidates the old privacy draft', () => {
  assert.ok(validate(originalCopy, originalPrivacy, { ...authority, sentryPodVersion: 'changed' }).some(x => x.id === 'privacy.pinnedSdk' && !x.pass));
});
