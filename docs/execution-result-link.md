# Execution grant link: change, signed decision, result (BRA-235 G16, ONY-01)

OFF: the approval detail route only mounts with `APPROVAL_PUSH_DETAIL`
(false), and the server routes need `PAIRED_PHONE_DECISIONS`,
`EXECUTION_GRANTS` and the executor contract flags. Synthetic tests only.

A tap on a paired approval (`p16_…`) opens one screen that matches three
separate server records. None is inferred from a push, an HTTP success or
local state.

| What | Source (platform main) | Phone check |
|---|---|---|
| The change | `POST /approvals/:id/paired/review` (#705/#716), tool `run.executor.effect.v1` from MOB-02 #758 | `lib/pairedReview.ts` verifies the review hash over the shown bytes; `parseExecutionInput` in `lib/executionResult.ts` accepts only the strict input (`op: "execute"`, `localTaskId` = effect assignment, `localActionId` = signed action id, eight effect fields). The approval run is never `pr16_` and never the executing run. A step review (`pipeline.step.review.v1`) is still accepted only on a `pr16_` run. |
| The signed decision | ES256 `braavo.signed-approval` via `POST /approvals/:id/paired/decide`, then the AJS-08 receipt `POST /approvals/paired/receipt` | `lib/pairedDecision.ts` (unchanged checks). Only a receipt that matches the decision and expiry is handed on, as `{decision, decidedAtMs}`. |
| The result | MOB-04 #755 `GET /executor/v1/effects/:effectId` (owner token, private, no-store) | `compareExecution`: every bound effect field must be equal (effect id and hash, assignment, computer, executing run, step, attempt, work session), the effect was dispatched before the decision, strict shape per status. |

Result shown after the decision (copy in `lib/executionResultCopy.ts`, 14 locales):

- `succeeded` / `failed`: settled after an approving decision. Only
  `succeeded` is success.
- `running`: dispatched, not settled. Never success.
- `abandoned`: the owner stopped waiting; whether it ran stays unknown.
- `rejected`: rejected and not settled. The copy says no result is recorded;
  it does not claim the step did not run (the effect was already dispatched).
- `conflict`: settled (or abandoned) before the approval, or settled after a
  rejection. The result did not come from this decision.
- `mismatch`: the readback does not describe the signed effect. Not shown.
- `unavailable`: 404 (contract off, other owner), any HTTP error, network
  error, signed out or phone session ended. Never a result.

"Check result" reads again (one read at a time) while the outcome stays on
screen for the same account and phone session.

Leaving the screen or the app hides the outcome (no snapshot of it), but the
phone keeps, in memory only, the identifiers of the signed effect and the
verified receipt (`lib/executionResultKeep.ts`): one slot, the latest tap, for
the account that decided. Coming back to the same link shows the outcome again
and reads the result from the server again; the earlier result is never shown
from memory, and no token or result is kept. Another phone session, another account or a new
sign-in never sees it, and the end of that phone session drops it; the same link otherwise stays
closed (the existing pin rule).

The notice before the decision exists only for an execution grant, and a grant
exists only with `EXECUTION_GRANTS` on. There the decision gates the step: the
executor consumes the grant once before the effect is handed to the computer
(MOB-02 b, MOB-04 b). So the notice says what the decision allows (approve: one run; reject: no
permission) and that nothing is shown as done until the computer reports it. It
never says the step ran or did not run; only the readback does.
Step reviews (`pr16_`) keep the review-only notice.

## Comparing the AJS-08 and MOB-04 deliveries

- AJS-08 gives a decision receipt from the committed paired decision row only.
  It proves who decided what and when, not that anything ran.
- MOB-04 gives the settlement of one effect, signed by the enrolled computer.
  It proves what the computer reported, not who allowed it.
- MOB-02 #758 is the join: the grant binds that one effect, so the receipt's
  decision and the settlement can be compared on the phone by effect id, hash
  and time order.

## Not here

- The desktop executor client that consumes the grant (BIL-02 d) and the CLI
  wiring of the grant request (EK2-04, DGR-04) are other repos.
- Device, live and usability evidence (H, L, U): see `dogfooding.md`.
