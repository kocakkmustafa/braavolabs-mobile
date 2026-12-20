# Template launch from the phone (MOB-06, BRA-442)

Gate: `lib/templateLaunch.ts`, used by `app/(tabs)/workflows.tsx` and `app/workflows/[id].tsx`.

Bound today (merged contracts only):
- Company scope: fresh `GET /pipelines/:id`; pipeline id, company id and company state (ACTIVE or DRAFT) must match, else no POST.
- Acknowledgement: the returned run must be this pipeline's and company's, else error, never a retry.
- Host: observed only (`GET /runs/:id` executionHost via `computerLocation`, MOB-04 #742). Never a selection, address or grant.
- Spend: a launch carries none. Platform-key paid calls are OFF; a customer budget is optional and server-enforced (MAL-01 #741 budget contract).

Open (needs server fields that are not merged): choosing an authorized machine at launch (MOB-04 b executor HTTP route, open PR), a per-launch budget or raise-or-terminate (MAL-01 d, open PR), MOB-10 revocation origin. The Android SDK pin (36 vs Expo modules wanting 37) is untouched; recorded only.
