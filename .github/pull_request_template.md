## Summary

<!-- One-paragraph description of the change. -->

## Scope

- [ ] Native screens (`app/`)
- [ ] Components (`components/`)
- [ ] Lib / hooks (`lib/`)
- [ ] Theme / design tokens
- [ ] Build config (`eas.json`, `app.json`, `package.json`, `tsconfig`)
- [ ] Docs only

## Risk

- [ ] Routine — refactor / docs / dev-only
- [ ] Standard — feature work touching one screen
- [ ] Elevated — auth, IAP, push, deep-linking, App Privacy
- [ ] Store-impacting — anything that affects App Store / Google Play
      review (privacy manifest, IAP, account deletion, sign-in flow)

## Test plan

- [ ] `pnpm lint` (tsc --noEmit) clean
- [ ] Manually exercised on iOS simulator
- [ ] Manually exercised on Android emulator
- [ ] Manually exercised on a physical device (push / IAP)
- [ ] Mock layer (`EXPO_PUBLIC_MOCK=1`) still boots without backend

## Store readiness

If this PR adjusts store-impacting surfaces:

- [ ] App Privacy declarations in `app.json` + `PrivacyInfo.xcprivacy`
      reviewed and updated
- [ ] No new permissions added without justification copy
- [ ] If IAP changed: receipt verification still terminates in
      `/api/v1/billing/iap/verify`; no client-side entitlement gate
- [ ] If account-creation paths changed: account-deletion screen
      still reachable

## Rollback plan

<!-- For Elevated / Store-impacting risk. -->

## Related

<!-- Links to web repo PR if mobile-web parity work, Linear, etc. -->
