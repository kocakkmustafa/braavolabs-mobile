# Template launch from the phone (MOB-06, BRA-442)

Gate: `lib/templateLaunch.ts`, used by `app/(tabs)/workflows.tsx` and `app/workflows/[id].tsx`.

Bound by the phone (contracts merged on main):
- Company scope: fresh `GET /pipelines/:id`; pipeline id, company id and company state (ACTIVE or DRAFT) must match, else no POST.
- Acknowledgement: valid run id; if the run carries a pipeline id or company id (`companyId` or the server row's `workspaceId`) they must match. Omitted fields are not checked (same as before MOB-06).
- Optional per-launch job budget: `triggerRun(..., { budget })` sends `budget` (maxUsd, maxTokens, maxSteps, timeoutMs, maxRetries) after the same strict validation as the server's JobBudgetSchema; none set means the body is unchanged. No screen offers it yet.
- Host: observed only (`observedHost`, from `GET /runs/:id` executionHost / `computerLocation`, MOB-04 #742). Not selected, addressed or granted. No screen shows it through this helper yet.
- Spend: a launch carries no spend authority. By the founder spending policy platform-key paid calls are OFF and a customer budget is optional; the server enforces, the phone does not verify.

Open: choosing an authorized machine at launch (needs the MOB-04 b executor HTTP route, open PR), raise-or-terminate after a budget stop (MAL-01 d, open PR), a budget input and host display on the screens (new i18n in all locales), MOB-10 revocation origin. The Android SDK pin (36 vs Expo modules wanting 37) is untouched; recorded only.
