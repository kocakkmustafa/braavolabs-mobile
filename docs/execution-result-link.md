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

Leaving the screen or the app hides the outcome (no snapshot of it). What the
phone knows about a decision lives outside the screen, in memory only
(`lib/approvalDecisionFlow.ts`): tied to the approval, the account (user,
company, sign-in generation) and the phone session, not to the tap. A new visit
of the same approval, also by Back and a new tap on the same notification, sees
one of four things: nothing (the normal path), "your decision is on its way"
(only from the decide POST on; no buttons; the outcome then appears here when
the receipt arrives), "it is not known whether it arrived" or the outcome. The result is read from the server again each time it is shown; no
token and no result is kept. The record removes itself when its phone session
ends (sign-out, unpairing), is never shown to another account, sign-in or phone
session, and a second decision for the same approval and phone session is
refused. Up to the decide POST the screen may stop the decision; after it only
account (including the sign-in generation), token, pairing and identity may.
A receipt arriving after the grant expiry with the screen open is shown too.

Not known: the POST went out and no matching receipt could be read (no answer,
404, 5xx, an odd reply, or an accepted POST whose receipt read failed). 404 is
not a refusal here: the server gives it for every reason, also to a POST that
the HTTP stack repeated after the first one had arrived. While the phone session
lasts the screen never says "link failed" for this and offers "Check result",
which reads the receipt again, one read at a time; it also reads once by itself
when the answer is lost and on each new visit. The end of the phone session
(sign-out, unpairing, its time limit, a refreshed access token) removes this
record too; the server then answers nothing for the old link, and the decision
still cannot be made twice. The decision is never sent again. Only 400, 401, 403, 426 and 429 to
the POST, or a phone that is set to offline, mean that nothing was decided.

The notice before the decision exists only for an execution grant, and a grant
exists only with `EXECUTION_GRANTS` on. There the decision gates the step: the
executor consumes the grant once before the effect is handed to the computer
(MOB-02 b, MOB-04 b). So the notice says what the decision allows (approve: one run; reject: no
permission) and that nothing is shown as done until the computer reports it. It
never says the step ran or did not run; only the readback does.
Step reviews (`pr16_`) keep the review-only notice.

The phone key signs a paired decision only for a `p16_` approval on a `pr16_`
run (step review) or a `pex_` run (the approval run that the server makes for
one computer step or one site permission), the same pattern in `lib/phoneKey.ts`,
`PhoneKey.swift` and `PhoneKeyPackage.java`. The prompt for a `pex_` run says
"Approve" or "Reject" in the user's language, never "review only".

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
