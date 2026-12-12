# Google Play closed testing plan — 12 testers × 14 days (draft, 2026-10-27)

Play requires personal developer accounts to run a closed test with at least
**12 testers opted in for 14 consecutive days** before production access is
granted. Status on the last console readback (2026-09-28, depo dışı yönetim notu):
closed test (Alpha) live with VC14, **8/12** opted-in testers, the 14-day clock
not satisfied; Internal VC28 active; Alpha VC28 not submitted.

This is a plan, not a portal change. Every console step is done by the owner or
Management.

## Entry criteria (before day 0)
1. A current signed AAB from the store-candidate source (mobile `main` after
   PR #32, or the exact SHA Management names), uploaded to the **Alpha** track by
   Management — Internal testers do not count towards the 12.
2. Data Safety form saved from `play-data-safety-draft.json` after owner review.
3. Review account and demo workspace records prepared (same account as the App
   Review sign-in fields; credentials never in this repository).
4. Sandbox purchase: license testers list selected in Play Console
   (2026-09-28: no list selected) so testers can exercise
   `com.braavolabs.individual.monthly` without charges — only once the product
   exists and a price is decided (`iap-declaration-draft.json`).

## Testers
- Target **at least 15 opted-in** testers (a margin of 3 over the minimum, since
  anyone who opts out before day 14 breaks the count).
- Source: the existing 8 + new invitations through a Google Group (one email
  list to manage). Use only consenting adults (the market is adults); no
  synthetic or shared accounts.
- Each tester needs the opt-in link and must install from Play, not a sideloaded
  APK.

## 14-day run
| Day | Check | Owner |
|---|---|---|
| 0 | Alpha release rolled out; opt-in link sent; count opted-in testers in Console | Management |
| 1–3 | Each tester signs in, enables notifications, opens Home/Companies/Runs, approves or rejects one synthetic approval | testers |
| 4 | Count ≥ 12 still opted in; chase anyone who has not installed | Management |
| 7 | Mid-point: Play pre-launch report + Android vitals (crash-free, ANR) reviewed; collect feedback through the Play testing feedback channel | Management + braavo session (fixes) |
| 8–13 | Fix-only builds allowed (new VC on Alpha does not reset the clock while testers stay opted in); no tester removal | braavo session → Management uploads |
| 14 | Console shows ≥ 12 testers for 14 days → apply for production access; answer the production questionnaire with the test feedback | Management |

## Acceptance evidence to record
- Opt-in count readbacks on day 0, 4, 7 and 14 (number only, no tester emails in
  the repository or reports).
- Alpha version code and the git SHA it was built from.
- Pre-launch report summary and crash-free rate.
- Date production access was requested and the Play answer.

## Risks
- Fewer than 12 testers remain on day 14 → the clock effectively restarts. The
  15-tester margin is the mitigation.
- Purchase testing is blocked until the Individual product and its price exist.
- RTDN was off on 2026-09-28; subscription renewals and cancellations will not
  reach the server until a Pub/Sub topic and service account are configured.
