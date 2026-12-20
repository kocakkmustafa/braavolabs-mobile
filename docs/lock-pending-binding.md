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

## Not done here (waits separately)

BRA-047 device delivery: a suspended/locked phone receiving the approval push and the lock-screen state
updating from it. Needs the sender, push credentials and a real device (H/U). Also open: signed build parity,
real device denial/expiry/cancellation, locked use. No live provider call was made.
