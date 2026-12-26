# Lock-screen pending count binding (MOB-11, BRA-431)

State binding only, behind the existing `LOCK_STATUS` OFF flag.

- The lock-screen pending count comes from `boundPendingCount` (`lib/lockPending.ts`): the authenticated
  `/approvals?status=PENDING` list, the same list an approval push resolves against (`lib/approvalTarget.ts`).
  Rows must have valid unique ids and status PENDING; rows past `expiresAt` are not counted.
- The count never exceeds the health aggregate. A malformed list, a non-integer or negative health count, a
  duplicate id or a settled row returns `null`: no lock sample is published (dashboard) or the display ends when the
  background read finds it (`LockStatusControl`).
- A push payload is never an input. No ids, descriptions or tokens leave the app; the native bridge still
  receives two integers and two interface labels.

## Limits, stated honestly

- Dashboard: rows the app already settled or marked EXPIRED are filtered before the check; a non-list body gives no sample.
  The background read validates the raw list and ends the display on anything else (and shows the unavailable text).
- The list read is unpaged; the platform may cap it (100 rows, `X-Result-Truncated`). A cut list has no known count:
  nothing is published, and a background read ends the display.
- Expiry uses the device clock, so a fast clock can understate the count; it never overstates.
- The same rule for a cut list holds for the Shortcut number (own switch, OFF): above the cap it turns off.
- After a decision the count may lag one 15 s poll (pre-existing).

## Locked phone

- Every approval push also wakes the app (`_contentAvailable`, server switch `LOCK_STATUS_WAKE`, OFF). With the plugin
  on, the AppDelegate hands the wake to `LockBridge.pushArrived`; it calls the one waiting `waitForWakeV1` callback and the
  screen reads the counts again through the same checks as on the way to the background. The push is only the signal:
  nothing in it is read.
- It works while the person opted in on this visit, the home screen was in front when the phone was locked, and the app
  is still in memory. Otherwise the numbers turn into a dash after 45 seconds, as before. iOS decides whether a wake arrives.
- A push that comes while a read is running is followed by one more read, because the running one may have missed it.
- When the sign-in token ran out on the locked phone, nothing is renewed there: the numbers turn into a dash and come back
  when the app is opened.
- A read that gets no answer (no connection, no time from iOS, 15 seconds over), or one that cannot be decoded, while the app
  is leaving the front or behind it leaves the display as it is; the next read decides. The numbers were confirmed less than
  45 seconds before or are a dash already.
- An app that iOS ended while locked cannot take its display away; it shows dashes until the home screen opens or iOS removes it.
- A decision made elsewhere sends no push of its own; the old number turns into a dash.
- Not used: an ActivityKit push token. It needs a sender with Apple's own push key next to the present Expo one.

## What ends the display

"Nothing could be read now" is not "switched off": the card stays and shows its age. It ends only for these reasons. A
development build writes the reason, without a number, to the Metro log as `[lock status] ended: ...`.

| Reason | Can it happen at Home or locked |
| --- | --- |
| The person switches it off, or dismisses the card | Off: in front only. Dismissed: yes, the app notices at the next read |
| Sign-out, another account | Yes, at once |
| The server ended the session | When the app is opened: locked, the read only learns that the token is no longer good, and the card turns into a dash |
| Live Activities are no longer allowed in Settings | Yes, at the next read |
| Another screen of the app, or the home screen is left | No, in front only |
| The server refuses the read or answers with an error (a run-out sign-in token does not count) | Yes |
| A number or list that is not usable, or a cut list | Yes |
| Nothing runs and nothing waits | Yes |
| A read without an answer, or a publish iOS does not take | No, in front only |

Before 2026-12-26 a read without an answer also ended it in the background, and a development build always ended it there:
the strict read refuses every address but the live one, so it failed before any request. A development build may now read
from the address it was started with; a release build still refuses it.

## Not done here (waits separately)

A real phone receiving the push while locked (needs push credentials, BRA-047, and a build with the plugin on). Also open: signed build parity,
real device denial/expiry/cancellation, locked use. No live provider call was made.
