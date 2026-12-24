# Build switches

A feature that is not open yet is off in every build. `EXPO_PUBLIC_<NAME>=1` opens it in one build; no value, `0`, `true` or any
other text leaves it off. The full list is `SWITCHES` in `app.config.js`; a test keeps it equal to what the code reads.

- A production build (`EAS_BUILD_PROFILE=production` or `EXPO_PUBLIC_ENV=production`) with a switch set stops and names it. A switch
  that was decided for the store build is added to `RELEASED` in `app.config.js` in its own reviewed change.
- Three switches also add their native part, so they need a clean native build: `EXPO_PUBLIC_LOCK_STATUS` (lock screen),
  `EXPO_PUBLIC_WATCH_DECISIONS` (Watch app, reviews and decisions together), `EXPO_PUBLIC_PAIRING_INTAKE` (phone key).
- Signing on the phone needs all of: `EXPO_PUBLIC_PAIRING_INTAKE`, `EXPO_PUBLIC_PAIRING_SCAN`,
  `EXPO_PUBLIC_PHONE_APPROVAL_SESSIONS`, `EXPO_PUBLIC_APPROVAL_PUSH_DETAIL`, `EXPO_PUBLIC_TRUSTED_DEVICES`.
- The demo build (`EXPO_PUBLIC_MOCK=1`) never opens signing, frames, the lock screen or the Watch.
- The server's own switch is separate and usually comes first.
