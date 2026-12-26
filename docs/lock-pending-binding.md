# Lock-screen pending count binding (MOB-11, BRA-431)

State binding only, behind the existing `LOCK_STATUS` OFF flag.

- The lock-screen pending count comes from `boundPendingCount` (`lib/lockPending.ts`): the authenticated
  `/approvals?status=PENDING` list, the same list an approval push resolves against (`lib/approvalTarget.ts`).
  Rows must have valid unique ids and status PENDING; rows past `expiresAt` are not counted.
- The count never exceeds the health aggregate. A malformed list, a non-integer or negative health count, a
  duplicate id or a settled row returns `null`: no lock sample is published (dashboard) or the single
  background transition read fails closed (`LockStatusControl`).
- A push payload is never an input. No ids, descriptions or tokens leave the app; the native bridge still
  receives two integers and two interface labels.

## Limits, stated honestly

- Dashboard: rows the app already settled or marked EXPIRED are filtered before the check; a non-list body gives no sample.
  The background read validates the raw list and fails closed (stops the activity, shows the unavailable text).
- The list read is unpaged; the platform may cap it (100 rows, `X-Result-Truncated`). A cut list has no known count:
  nothing is published, and a background read fails closed.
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
  when the app is opened. Every other failed read in the background ends the display.
- A read of the home screen that gets no answer, or one that cannot be decoded, while the app is leaving the front leaves
  the display as it is; the next read decides. The numbers were confirmed less than 45 seconds before or are a dash already. An error answer, a refusal,
  a list or a number that is not usable ends it there too, and so does any failed read while the app is in front.
- An app that iOS ended while locked cannot take its display away; it shows dashes until the home screen opens or iOS removes it.
- A decision made elsewhere sends no push of its own; the old number turns into a dash.
- Not used: an ActivityKit push token. It needs a sender with Apple's own push key next to the present Expo one.

## Not done here (waits separately)

A real phone receiving the push while locked (needs push credentials, BRA-047, and a build with the plugin on). Also open: signed build parity,
real device denial/expiry/cancellation, locked use. No live provider call was made.
