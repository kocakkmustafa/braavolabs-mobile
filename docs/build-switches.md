# Build switches

A feature that is not open yet is off in every build. `EXPO_PUBLIC_<NAME>=1` opens it in one build; no value, `0`, `true` or any
other text leaves it off. One older switch differs: `EXPO_PUBLIC_OUTBOUND_EMAIL` opens only with `true` and `1` does nothing; keep it
unset (legal finding B-06). The full list is `SWITCHES` in `app.config.js`; a test keeps it equal to what the code reads. Features that still
stand as a fixed `false` in the code are not on the list and cannot be opened by a build.

- A production build (`EAS_BUILD_PROFILE=production` or `EXPO_PUBLIC_ENV=production`) with a switch set stops and names it. A switch
  that was decided for the store build is added to `RELEASED` in `app.config.js` in its own reviewed change.
- Any other build with a switch set must say what it is: `EXPO_PUBLIC_ENV=development` or `preview`. Without it the build stops too.
- By hand the check knows only what it is told. Give a signed store build and `eas update --branch production` always
  `EXPO_PUBLIC_ENV=production` in front; a `.env` with `development` would let a leftover switch pass.
- Four switches also add their native part, so opening AND closing one needs a clean native build (`expo prebuild --clean`;
  an old `ios` or `android` folder keeps the part): `EXPO_PUBLIC_LOCK_STATUS` (lock screen), `EXPO_PUBLIC_HOME_WIDGET` (home screen),
  `EXPO_PUBLIC_WATCH_DECISIONS` (Watch app, reviews and decisions together), `EXPO_PUBLIC_PAIRING_INTAKE` (phone key).
- Signing on the phone needs all of: `EXPO_PUBLIC_PAIRING_INTAKE`, `EXPO_PUBLIC_PAIRING_SCAN`,
  `EXPO_PUBLIC_PHONE_APPROVAL_SESSIONS`, `EXPO_PUBLIC_APPROVAL_PUSH_DETAIL`, `EXPO_PUBLIC_TRUSTED_DEVICES`.
- The demo build (`EXPO_PUBLIC_MOCK=1`) never opens signing, frames, the lock screen, the home screen widget or the Watch.
- `EXPO_PUBLIC_PURCHASE_ACCOUNT_TOKEN`: a purchase carries a token of the workspace and the person who buys (`lib/purchaseAccount.ts`),
  and a purchase that carries somebody else's is not taken up here. Purchases without a token are treated as before.
- `EXPO_PUBLIC_MEMORY_ASK`: the run screen asks "May this run remember something?" (`lib/memoryAsk.ts`, `components/RunMemoryAsk.tsx`).
  The server names the questions (`GET /memory/options`) and takes the answer (`POST /memory/capture-consent`); one yes is for one entry and
  five minutes. Where the server names none, nothing is shown.
- `EXPO_PUBLIC_ARTIFACT_REVIEW_WORDS` (with `EXPO_PUBLIC_ARTIFACT_REVIEW`): a rejected plan or spec can carry a reason, which is part of what
  is signed (`lib/reviewWords.ts`). The field is offered only when the server and the computer name version 2 too. Needs a build with
  this native signer; an update over the air to an older build offers no field. Open it after the server knows version 2.
- The server's own switch is separate and usually comes first.
