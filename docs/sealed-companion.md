# Sealed companion sessions on the phone (ONY-15)

Client side of platform `docs/relay-sealed-envelope.md`. Build flag `EXPO_PUBLIC_SEALED_RELAY=1`, **OFF** by default: nothing opts in, no computer is asked about and the companion screen is as before. It also needs a native build with the phone key (`plugins/withPhoneKey.cjs`), phone approval sessions and a server with the sealed relay on.

- **Which computer:** the server names the computer's key, so it is not trusted for it. The owner compares the letters on both screens once; the phone keeps key id and a digest of the key in secure storage, per account. Another key under an allowed name is refused.
- **Which phone:** the join is signed by the paired phone key through its own native operation, `signRelay`. It accepts only this phone's agreement statement. No other operation accepts that statement.
- **What is shown:** in a sealed session only what the allowed computer sealed for this phone, plus the server's own lifecycle and approval routing. Readable content is dropped.
- **Yes:** possible only when the question's text came sealed. The phone sends a sealed Yes that names the text, then the readable one that the server records. Deny and Stop stay readable and need no sealed channel.
- **Limits:** the phone key and its session live at most five minutes, so a sealed session closes on the phone after that and the phone must register again. A lasting phone key removes this. Command receipts are not shown for sealed sessions. A sealed session has no label, so a daemon chat appears as an ordinary companion session.

Files: `lib/sealedCompanion.ts` (which computer, joining, events), `lib/relay-sealed-core.ts` (the same file as in the CLI and the desktop app), `lib/relay-sealed-phone.ts` (the phone's half; they keep it for their tests), `lib/relay-sealed-noble.ts`, `components/SealedCompanionCard.tsx`. `lib/relay-sealed-host.fixture.ts` is their host file, for tests only. Change shared files in all three repositories together.
