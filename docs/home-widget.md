# Home screen widget: waiting approvals (MOB-11)

iPhone only, small size, behind the build switch `EXPO_PUBLIC_HOME_WIDGET` (off, `docs/build-switches.md`). It is separate
from the lock screen's switch; either can be in a build without the other.

- **What it shows:** the number of waiting approvals and the time it was read. No title, id, name or account. A tap opens the
  approvals. After 30 minutes the number turns into a dash by itself, also when the app is never opened again. iOS hides it on
  a locked phone according to the person's own setting (`privacySensitive`).
- **The person decides:** off until it is turned on in Settings, Notifications. The choice is kept per account and workspace in
  the phone's secure storage. Signing out, another account or workspace, or turning it off takes the number away.
- **When it is read:** when it is turned on, at the start of the app, when the app is left, and when an approval push wakes the
  app (`_contentAvailable`, the server's own switch). The push is only the signal; nothing in it is read. iOS decides whether a
  wake arrives. A push during a reading is followed by one more reading.
- **Which number:** the lock screen's rule (`docs/lock-pending-binding.md`): never more than the list of waiting approvals can
  account for, and none when the server cut that list.
- **When a reading fails:** one reading has 15 seconds. Without a connection, or when the sign-in ran out, the old number stays
  with its time until the 30 minutes are over; nothing is renewed in the background. When the server refuses the account
  (403), the number goes away.

## Build

`plugins/withHomeWidget.cjs` adds the extension `BraavoWidget` (`<bundle id>.widget`) and the App Group
`group.<bundle id>.widget` to the app and the extension. Both need to exist in the Apple account before a signed build. In
`app.json` it stands before the lock screen's plugin: Expo runs the later one first, and the widget then joins its receiver.
Without the group in the signature the widget cannot be filled, and the settings row says so.

## Not proven here

The look on a phone, a signed build with the group, and a wake by a real push. A decision made elsewhere sends no push; the
number follows at the next reading. There is no Android widget.
