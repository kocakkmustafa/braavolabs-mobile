# Run cost limit and approval on the phone (MAL-02 mobile, BRA-426)

Flag: `RUN_COST_CONSENT_PHONE` in `lib/decisionQueueConfig.ts`, OFF. Server side: platform #792 (`POST /pipelines/:id/cost-quote`, `costConsent { quoteId, upperBoundUsd }` on `/run`, server flag `RUN_COST_CONSENT`).

Flow (workflow screen, Run): read the quote -> show it -> the person presses "Approve and run" -> one start request carrying exactly that quote id and limit.

- Verified: the server holds the task budget before every call (cap on, no provider risk). Shown as "Verified upper limit".
- Unverified: a task budget applies but cannot be guaranteed; the main line says Unknown (the approved limit is null) and the budget is shown apart as "Task budget (not verified)", with the server's reasons (unknown codes shown as "other", never dropped).
- Unbounded: no limit known. Shown as "Unknown", never as a dollar figure or zero; consent carries `null`.
- A verified `0.000000` is a real zero limit and differs from unknown.
- A malformed or inconsistent quote is refused ("cannot be read"); no run starts.
- The approval is valid 120 s on the phone, counted from when the offer was shown (the server has no expiry) and must equal the offer shown; otherwise refused.
- A refused start (409/400) is never resent. The quote is read again; if it moved the person sees "limit changed" and starts again.
- If the server flag is OFF the quote says `consentRequired: false`; the phone still shows the offer, and the server ignores the consent.

Not covered: the Run button on the workflows tab (`app/(tabs)/workflows.tsx`) still starts without consent; the sheet stays open if the screen is left; a server cost-consent 409 on a path or client without this flag shows the generic conflict text (turn the phone flag on before the server flag); `/jobs/start` plan cards and person-less starts (server side not gated); consent is not stored on the Run; real-device steps in the receipt.
