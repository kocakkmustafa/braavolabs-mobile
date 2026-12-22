# Limit raise and Stop approvals on mobile (MAL-04, BRA-234)

Two separate, explicit approvals, each with a limit/state check against a fresh server read right before the write. Mobile decides nothing: the server enforces (`PATCH /companies/:id/budget` needs `billing:budget` and is audited; `POST /runs/:id/stop` checks the run state).

## Raise (company screen, `components/LimitRaiseSection.tsx`, `lib/limitDecision.ts`)
1. Shown only when a limit is set and the budget read succeeded (no limit = nothing to raise; unreadable = fail closed). When another section asked for the raise, the reason and a retry are shown instead of nothing. A month without a costed run (`spentUsd: null`) counts as nothing spent, so a limit of 0 can be raised. The budget is read again on refresh and whenever the raise is asked for.
2. Limit check (`planRaise`): valid cent amount, strictly above the current limit, strictly above what is already spent, at most 1,000,000 USD (server maximum). Limit 0 (paid calls off by policy) can be raised explicitly; server-side enforcement of customer limits is still flag-gated (below).
3. Review screen with exact from / to / spent, then a separate "Approve raise to X" press. The approval is bound to company, from and to amounts, one-shot (`consume`).
4. Right before the write the budget is read again (`checkRaiseFresh`): changed limit, unreadable or new limit not above spend → nothing is written, the person re-reviews.
5. The write names the approved old limit (`expectedMonthlyBudgetUsd`). If the stored limit is another one by then, the server writes nothing and answers `409 BUDGET_CHANGED`; the phone reads the budget again, shows the new limit and asks for the amount again. The old amount and its approval are not reused.
6. The server ack must echo exactly the approved limit; the section then re-reads the budget.
7. Raising never starts, resumes or stops a run.

## Stop (run screen, existing confirm dialog, unchanged code)
Stop keeps its own destructive confirmation and is never part of the raise flow. Its state check is the existing `eligible()` re-check when the person presses the destructive button (same screen visit, same auth session, the polled run still stoppable), and the server refuses a run that is not stoppable (`POST /runs/:id/stop`). `planStop` and the fingerprint exist so a raise approval can never authorize a stop and the reverse (unit-tested); the two flows share no state. An extra fresh GET before the stop was tried and dropped: it adds nothing the server check does not already give, and a failed read must never block a spend-reducing stop.

## Not covered (recorded gaps, nothing invented)
- The raise is reached from the company screen, from a run stopped on the limit (`SpendStopNotice`), from a model choice the limit refuses and from Ask for a company (model-authority.md). A push message does not open it.
- Customer budget enforcement is behind `PROVIDER_SPEND_CAP` (OFF).
