# Team seats in the iPhone app (EK4-04)

A manager of a workspace buys a number of Team seats, or adds seats, on the plans screen. The App Store sells and names
the price. The server verifies the purchase and counts the seats. The phone never turns a purchase into seats.

## Switches

| Where | Name | Default |
| --- | --- | --- |
| App build | `EXPO_PUBLIC_TEAM_SEATS` | off; on only when exactly `1`, iPhone only |
| Server | `TEAM_SEATS` | off; `/billing/seats` answers 404 and the card stays hidden |

Turn the server on first. The card needs a new app binary, because `modules/team-seats` is native code; an
over-the-air update cannot add it. An older binary says that a newer version is needed.

## What it needs

- Xcode 27.3 to build and iOS 27.3 to buy. Only that StoreKit tells the price of a seat. The podspec sets
  `BRAAVO_MULTISEAT` when the selected iPhone SDK is 27.3 or later, so run `pod install` with the same Xcode that builds.
  With an older SDK the module builds and answers "not supported".
- `com.braavolabs.team.monthly` and `com.braavolabs.team.yearly`, for sale as group purchases, in the same subscription
  group as the Individual plan. No price is in this repository.
- In App Store Connect: invitations hosted by the developer. The server does not count a group whose invitations Apple
  hosts.

## The order of a purchase

1. The person picks a number between 2 and 100. The total is the store's price for that number.
2. Every subscription this Apple account ever had in the app goes to `POST /billing/iap/verify`. A new purchase
   continues the old chain, so a chain of another Braavolabs account must stop the purchase before any charge.
3. The plan and the seats are read again; for a change the server asks the store for the count of this moment. Nothing
   is bought when that count cannot be read, when the chosen total is not more than it, or when the workspace already
   pays for a plan that this Apple account cannot replace.
4. The App Store sheet. `seats` is the total after the purchase, not the number added.
5. The transaction goes to `POST /billing/iap/verify`. It is finished only after the server confirmed a Team plan.
6. The seats are read once more. "Confirmed" appears only when the server counts at least the number asked for.

Fewer seats: only in the App Store's own subscription settings, from the next renewal.

## Outcomes

| Outcome | Bought? | What the person can do |
| --- | --- | --- |
| `done` | yes, counted | |
| `counting` | yes, number not there yet | Count again |
| `unconfirmed` | yes, the server did not confirm | Restore purchases |
| `unlinked` | yes, but the chain belongs to another account | contact support |
| `pending` | waits for approval | come back later; a first purchase needs Restore purchases, added seats arrive alone |
| `unknown` | nobody can say | look at the App Store subscriptions |
| `check-failed` | no; the server refused to check an earlier purchase, failed on the same one twice in a row, or only support can place its plan | contact support |
| `cancelled`, `refused`, `changed`, `not-checked`, `other-account` | no | |

After the five outcomes from `counting` to `unknown` the buy button stays locked until "Count again" has read the
server and the store, also when the person leaves the screen. A refund reaches the server
from Apple; the card shows the server's state.

## Known edges

- A chain that is missing from the local StoreKit history is not seen in step 2. The server then refuses in step 5
  (`unlinked`).
- A restart of the app forgets that lock. A purchase that still waits for approval is then not known to the phone, and a
  second request is possible.
- `capacity` is the sum of all subscriptions of the workspace. The card therefore offers a change only when one
  subscription gives Team (`teamPurchases`), this Apple account holds it and it was not bought on the web.
- A workspace can pay for a plan the server's ledger has no row of. The server says so (`unrecordedPlan`), and nothing is
  sold beside it. A server that does not send these fields shows no card content, only "could not be loaded".
- A pre-check by `verify` also links an own subscription that was not linked yet. That is what a restore does too.

## Checks

```sh
npx vitest run --maxWorkers=1 lib/teamSeats.test.ts lib/teamSeats.ui.test.ts lib/plansSession.test.ts
swiftc modules/team-seats/apple/SeatTotals.swift modules/team-seats/tests/main.swift -o /tmp/seat-totals && /tmp/seat-totals

# The 27.3 branch without Xcode 27.3, against a stand-in for Apple's declarations
xcrun swiftc -typecheck -D BRAAVO_MULTISEAT -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" \
  -target arm64-apple-ios17.0 modules/team-seats/apple/SeatTotals.swift \
  modules/team-seats/apple/TeamSeatsStore.swift modules/team-seats/tests/apple-27.3-contract.swift
```

The stand-in was written from Apple's documentation (read 2026-12-23). It does not prove that the real SDK accepts the
code; the first build with Xcode 27.3 does. The tests use a synthetic store. No real purchase was made.
