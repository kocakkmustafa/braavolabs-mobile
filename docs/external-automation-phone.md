# MOB-14: external automation on the phone (flag OFF)

Flag: `EXTERNAL_AUTOMATION_PHONE` in `lib/externalAutomation.ts` (constant `false`). Off = no health read, no new card, the generic approval card as before.

Parents (merged on platform main): OTO-01 `GET /external-connections/:id/health` (server flag `EXTERNAL_AUTOMATION_HEALTH`), OTO-03 n8n RETRY of one FAILED execution and STOP of one RUNNING execution (server flag `EXTERNAL_RETRY_STOP`), each an `EXTERNAL_CONTROL` approval whose pending list row carries `controlReview`.

What the phone does (flag on):
- Card for an `EXTERNAL_CONTROL` approval whose `controlReview` is exactly the server shape, action RETRY or STOP, and matches the row's `id` and `runId`; anything else keeps the generic card.
- Health of that connection: OK / LATE / NO_SUCCESS from the server verdict. A malformed, foreign, stale (>10 min) or failed read is UNKNOWN, never OK. A poll error is only a warning. `started` basis is labelled. Cost shows only counts, unknown is never zero.
- Decision: one `POST /approvals/:id/decide` with the server's `controlReview` echoed (approve only), a written reason for STOP (client check + server rule), owner verification (biometric) before approve. Never replayed after a token refresh.
- Uncertain outcome (network, timeout, 408/429/5xx, bad body): the card says the result is unknown, reads the approval once, and never sends the decision again by itself. If the read still shows PENDING the person may decide again deliberately. An APPROVED record is always shown as "automation run not confirmed".

Not done / gaps: no server alert push for LATE (OTO-01 is pull only); no connection list on the phone (health is shown in the card of an approval); PAUSE/RESUME/TRIGGER keep the generic path; live n8n retry/stop is unverified (platform loopback only); real-device steps are the founder's.
