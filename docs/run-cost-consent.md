# Run cost limit and approval on the phone (MAL-02 mobile, BRA-426)

Build switch: `EXPO_PUBLIC_RUN_COST_CONSENT=1` (`RUN_COST_CONSENT_PHONE` in `lib/decisionQueueConfig.ts`), OFF. Server side: platform #792 and its MAL-02 follow-up (`POST /pipelines/:id/cost-quote`, `costConsent { quoteId, upperBoundUsd }` on `/run`, server flag `RUN_COST_CONSENT`).

Flow: read the quote -> show it -> the person presses "Approve and run" -> one start request carrying exactly that quote id and limit. All three starts of a workflow by a person use it: Run on the workflow screen, Run on the workflows tab, and the start from an imported draft (`components/DraftWorkflowStart.tsx`). The shared part is `lib/useRunCostConsent.ts`; each screen keeps its own lock, eligibility rules and way of showing a text.

- Verified: the server holds the task budget before every call (cap on, no provider risk). Shown as "Verified upper limit".
- Unverified: a task budget applies but cannot be guaranteed; the main line says Unknown (the approved limit is null) and the budget is shown apart as "Task budget (not verified)", with the server's reasons (unknown codes shown as "other", never dropped).
- Unbounded: no limit known. Shown as "Unknown", never as a dollar figure or zero; consent carries `null`.
- A verified `0.000000` is a real zero limit and differs from unknown.
- A malformed or inconsistent quote is refused ("cannot be read"); no run starts.
- The approval must equal the offer shown. It expires 120 s after the offer was shown, counted on the phone. `quote.validUntil` is never compared with the phone's clock, which may be wrong; a malformed one makes the whole quote unreadable, and a quote that ran out on the server is refused there.
- Leaving closes the sheet and counts as "not approved": blur (another screen or tab), sign-out, another account, unmount. The waiting start ends and its lock is released; a press that arrives later, or belongs to an earlier sheet, does nothing. A rotated access token is not leaving.
- A refused start is never resent. On the workflow screen and the workflows tab a refused consent (`cost-consent-*`) reads the quote again; if it moved the person sees "limit changed" and starts again. The draft start shows the general error text instead.
- If the server flag is OFF the quote says `consentRequired: false`; the phone still shows the offer, and the server ignores the consent.
- Phone flag OFF, server flag ON: the 409 `cost-consent-required` reads "This version of the app cannot confirm the cost limit yet. Nothing was started." on all three starts, not the company conflict.

Run detail: when `GET /runs/:id` carries `costConsent`, one line (`components/RunCostApproval.tsx`) says "approved up to <amount>" (status verified only) or "approved without a verified limit", with the date. `null`, absent or unreadable: no line. It does not depend on the phone flag; the server sends the field only with its own switch ON.

Tests: `lib/runCostConsent.test.ts` (rules and copy), `lib/runCostConsentScreens.ui.test.ts` (the three real starts, flag ON and OFF).

Not covered: `/jobs/start` plan cards and `/paired-review` (this app does not call them today); starts without a person (webhook, schedule, marketplace) carry none by contract; real-device steps in the receipt.
