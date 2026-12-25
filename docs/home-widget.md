# Home screen widget: waiting approvals (MOB-11)

iPhone only, small and medium size, behind the build switch `EXPO_PUBLIC_HOME_WIDGET` (off, `docs/build-switches.md`). It is separate
from the lock screen's switch; either can be in a build without the other.

- **What it shows:** the number of waiting approvals and the time it was read. No title, id, name or account. A tap opens the
  approvals; signed out it opens the sign-in, and the approvals are then one tap away. After 30 minutes the number goes away by itself, also when the app is never opened again. iOS hides it on
  a locked phone according to the person's own setting (`privacySensitive`); VoiceOver then does not say it either.
- **Without a number** it says why, one word of a fixed list (`WidgetWhy`) with its own text: nothing read yet, turned off,
  signed out, no company chosen, no right to see approvals, out of date, no connection. A lost connection is also said beside a
  number that is still shown. It too is said for 30 minutes only, then the widget is "out of date".
- **Language:** the one chosen in the app, kept as a language tag beside the number, with its direction; region
  and clock (24 hours or not) are the phone's. The name and the
  description in the gallery follow the phone. Text grows up to the second accessibility size; beyond it the words would be cut.
- **The person decides:** off until it is turned on in Settings, Notifications. The choice is kept per account and workspace in
  the phone's secure storage. Signing out, another account or workspace, or turning it off takes the number away, also while
  the error screen stands in the place of the app.
- **When it is read:** when it is turned on, at the start of the app, when the app is left, and when an approval push wakes the
  app (`_contentAvailable`, the server's own switch). The push is only the signal; nothing in it is read. iOS decides whether a
  wake arrives. A push during a reading is followed by one more reading.
- **Which number:** the lock screen's rule (`docs/lock-pending-binding.md`): never more than the list of waiting approvals can
  account for. When the server cut that list there is no new number; the last one stays with its time.
- **When a reading fails:** one reading has 15 seconds. Without a connection the last number stays with its time and "No
  connection" until the 30 minutes are over. A server fault leaves it as it is. When the server refuses the account (403), or
  the sign-in ran out or was ended on another device (401), the number goes away. Nothing is renewed in the background, so the
  two cases of a 401 cannot be told apart there; the app in front finds out, and a renewed sign-in reads again. The phone hears of an end elsewhere only at its
  next reading: until then the last number can stay, at most for its 30 minutes.

## Build

`plugins/withHomeWidget.cjs` adds the extension `BraavoWidget` (`<bundle id>.widget`) and the App Group
`group.<bundle id>.widget` to the app and the extension. Both need to exist in the Apple account before a signed build. In
`app.json` it stands before the lock screen's plugin: Expo runs the later one first, and the widget then joins its receiver.
Without the group in the signature the widget cannot be filled, and the settings row says so. The plugin also declares the shared
defaults (reason 1C8F.1) in the privacy file of the app and of the extension. A signed build in Expo's cloud may need the
extension named under `extra.eas.build.experimental.ios.appExtensions`; that is not set and not tried.

`scripts/check-home-widget.swift` runs the shared note on a Mac and `scripts/check-home-widget-bridge.swift` the app's side
against stand-ins for UIKit; `lib/homeWidgetBuild.test.ts` calls both there.

## Not proven here

The look on a phone, a signed build with the group, and a wake by a real push. A decision made elsewhere sends no push; the
number follows at the next reading. The same holds for a decision that is still being sent when the app is left. A push that has
to start a closed app may not get enough time for a reading; the last number then stays with its time. An account that ends
before the app has drawn its first screen takes its number away at the next start, at most 30 minutes later. There is no Android widget.
